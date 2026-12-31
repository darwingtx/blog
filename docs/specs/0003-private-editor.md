# SPEC-3 — private editor with a password (blog.chewi.dev)

Darwin wants to write posts from the browser at https://blog.chewi.dev/admin, log in with a password, save, and
have the post go live WITHOUT rebuilding or restarting the container ("so that the system saves it automatically").

## Constraints

- The public blog stays a static Astro build served by nginx: no SSR, no Node at runtime for the public site.
- Same loopback port 8085, same container `blog-web`, same tunnel route. The admin panel lives behind nginx.
- The published site is rebuilt by the admin API, in the background, and swapped into place atomically, never by
  `docker compose up` or a container restart.
- Everything secret lives in files on the homelab host, never in git.

## Architecture

```
nginx (8085)
  / -> static dist/  (document root)
  /admin, /admin/  -> admin/ static assets (index.html, editor.js, style.css)
  /api/  -> 127.0.0.1:8096  (editor API: python3 stdlib, run by the container)
```

Container entrypoint `entrypoint.sh` (replaces nginx's default CMD):
1. ensure `/data` (bind mount `stacks/blog/data`) exists;
2. start `python3 /srv/editor/server.py` on 127.0.0.1:8096 in the background (logs to stdout);
3. `exec nginx -g "daemon off;"`.
Container image must include `python3` (nginx:1.30-alpine + `apk add --no-cache python3`) and Node 22 for builds?
— the image is multi-stage: the **build stage already runs node**; copy `node` AND its runtime libs? No: simplest is
a small `node:22-alpine` build stage whose `node` binary is copied into the runtime image
(`COPY --from=build /usr/local/bin/node /usr/bin/node`; Alpine node is a self-contained musl binary, it needs
nothing else — verify with `docker run --rm blog-web node -v`), plus copy `/app/node_modules` (for `astro build`)
and the build sources (`src/`, `public/`, `astro.config.mjs`, `package.json`, `tsconfig.json`,
`node_modules/`) into the runtime image at `/app`. The runtime image therefore carries `/app` (sources +
node_modules) and `/usr/share/nginx/html` (the initial static build).

## Data layout (bind mount `stacks/blog/data` → `/data` inside the container)

- `/data/posts/<slug>.md` — posts authored in the editor (Markdown with the same frontmatter). The editor writes
  here. On every publish, ALL files in `/data/posts/` are synced into `/app/src/content/blog/` (overwriting the
  same slug; files deleted in the editor are not deleted from the repo build, only overwritten — keep it simple and
  safe). The editor list = `/data/posts/` merged with the repo posts (repo posts are read-only in the editor:
  show a badge "del repo", editing makes a copy in /data/posts that shadows the repo file of the same slug).
- `/data/site/` — built output, the "live" copy nginx serves after a publish: `/data/site/current` (symlink) →
  `/data/site/build-<ts>/`. nginx `root` = `/usr/share/nginx/html` stays the **default**; a publish rebuilds into
  `/data/site/build-<ts>/` and on success: `ln -sfn build-<ts> current`, then nginx root must point at the
  symlink. To avoid changing `root` per build: set nginx `root /data/site/current;` and copy the image's initial
  dist into `/data/site/build-initial/` + symlink at container start (entrypoint step 0, idempotent: if
  `/data/site/current` missing → create it from `/usr/share/nginx/html`). nginx resolves symlinks on each request
  (`disable_symlinks off` default) — the swap is atomic.
- `/data/editor/` — `password.hash` (written by the setup step below), `secret.key` (random 32 bytes hex; used for
  session cookie HMAC and scrypt salt).
- `/data/state.json` — `{ "build": "<ts>", "status": "ok"|"error"|"building", "error": null|"msg", "started": ts, "finished": ts }`.
- `/data/editor.log` — append-only log of publish attempts (time, ok/error, message).

## Auth (password + session cookie)

- Password hash: scrypt (Python `hashlib.scrypt`, n=2**14, r=8, p=1, 32 bytes) with a random 16-byte salt stored
  in `password.hash` as `scrypt$<salt hex>$<hash hex>`. Verify with `hmac.compare_digest`.
- Session cookie `blog_sid`: value `expires_ts.hexsig` where `hexsig = HMAC-SHA256(secret.key, expires_ts)`.
  `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000` (30 days). No server-side session store.
- Endpoints:
  - `POST /api/login` JSON `{"password": "..."}` → 200 `{"ok":true}` + Set-Cookie, or 401 `{"ok":false,"error":"..."}`.
    Rate limit: max 5 failed attempts per 15 minutes (in memory, per IP from `X-Forwarded-For` first value or
    `X-Real-IP` or the socket address), then 429 with `Retry-After`. A successful login clears the counter.
  - `POST /api/logout` → clears cookie.
  - `GET /api/session` → `{"ok":true}` if valid cookie, else 401 (the editor page calls it on load to decide
    login form vs editor).
  - All other `/api/*` require a valid cookie → 401 `{"ok":false,"error":"no autorizado"}`.
- Login page: `/admin/` serves the editor shell; the JS shows a password form when `/api/session` is 401. Plain
  form, no external assets, Spanish copy ("Entrar al editor", "Contraseña", "Salir", "Guardar", "Publicar",
  "Estado:", "Último despliegue:").
- Constant-time compare, no password echo in logs, no password in JS, no remember-me beyond the 30-day cookie.

## Editor API (all JSON, guarded by the session cookie)

- `GET /api/posts` → `[{slug, title, date, draft, tags, source: "editor"|"repo", updated}]` sorted by date desc.
- `GET /api/post?slug=<slug>` → `{slug, raw}` (raw Markdown file content with frontmatter).
- `PUT /api/post` body `{"slug": "...", "raw": "..."}` → validate: slug matches `^[a-z0-9]+(?:-[a-z0-9]+)*$`,
  raw ≤ 200 KB, frontmatter block delimited by `---`, must contain `title`, `date`, `description`; write atomically
  (tmp + `os.replace`) to `/data/posts/<slug>.md`, then trigger a publish. Respond `{ok:true, slug, publish:"queued"}`.
- `POST /api/post/delete` `{"slug"}` → delete from `/data/posts/` (repo originals are never deleted; respond 400
  for repo-only posts), then publish.
- `POST /api/publish` → rebuild (used by the "Publicar" button and automatically after every save/delete).
- `GET /api/status` → `state.json` content + `current_build` + the public URL of the site.
- Publish pipeline (background thread, one at a time — a lock; a new request while building re-runs after it ends):
  1. state → `building`;
  2. sync `/data/posts/*.md` → `/app/src/content/blog/` (copy, overwrite same name);
  3. run `node node_modules/astro/bin/astro.mjs build` (cwd `/app`, env `SITE_URL=https://blog.chewi.dev`,
     `--root /app` if needed) into a temp out dir `/data/site/build-<ts>/` — pass `--outDir` or set it via env;
     astro build writes `dist/` by default: build into `/app/dist.tmp` then move to `/data/site/build-<ts>/`
     (same filesystem? `/app` and `/data` are different mounts — copy, then remove `/app/dist.tmp`);
  4. verify the new build has `index.html`, `blog/index.html`, and the saved slug's `blog/<slug>/index.html` when
     the save was a post; if missing → fail, keep the old `current`;
  5. `ln -sfn build-<ts> /data/site/current` (atomic rename: `ln -sfn` to a temp link name then
     `os.replace(tmp_link, /data/site/current)`);
  6. state → `ok`, write `/data/editor.log`.
  Errors: state → `error` with the last lines of stderr (≤ 2000 chars); old site stays live.
- Also make the build fast: the editor build uses the existing `node_modules` (no npm install). Node memory fine.

## Editor UI (`admin/index.html` + JS/CSS, no frameworks, no CDN)

- Single page, Spanish, fits the blog palette (paper #f8f5ef, ink #111111, red #d0101a, dark theme via
  `prefers-color-scheme` is fine without a toggle).
- Layout: top bar with "blog.chewi.dev · editor", session status, "Salir". Left column: list of posts (title, date,
  draft chip, source chip) + "Nuevo post". Right: title field, slug field (auto from title, editable), date field
  (`<input type="date">`), description (one line), tags (comma separated), draft checkbox, body `<textarea>`
  (markdown, monospace, min-height 50vh). Buttons: "Guardar" (PUT), "Publicar" (POST /api/publish), "Eliminar"
  (with `confirm()`).
- On save: show "Guardando…" → response → "Publicado: <slug> · <hora>" and refresh `/api/status` every 2 s until
  status is ok/error; show the state line at the bottom ("Último despliegue: 14:32:10 · ok").
- Unsaved-changes guard (`beforeunload`).
- Keyboard: Ctrl/Cmd+S saves.
- Mobile-friendly (single column under 800px).
- The editor page sets `<meta name="robots" content="noindex">` and nginx adds `X-Robots-Tag: noindex, nofollow`
  for `/admin` and `/api` locations; `/api` also gets `Cache-Control: no-store`.
- nginx: `location /api/ { proxy_pass http://127.0.0.1:8096; ... }`, `location /admin { try_files /admin/index.html =404; }`
  (no directory listing), the static `root` becomes `/data/site/current`. Keep all security headers, CSP must
  allow the editor page's inline-free scripts/styles: put JS/CSS in `/admin/editor.js` and `/admin/editor.css`
  (no inline script → same CSP `script-src 'self'` works; keep the Astro meta CSP for public pages untouched).
  Wait: the CSP meta is inside the public pages only; nginx sets only `frame-ancestors` etc. For `/admin` add a
  stricter CSP header if easy (`default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'`).
  The `/admin` location needs `alias` or a dedicated `root /usr/share/nginx/admin-root` — put the admin files in
  the image at `/usr/share/nginx/admin/` and `location /admin/ { alias /usr/share/nginx/admin/; try_files $uri =404; }`
  plus `location = /admin { return 301 /admin/; }`.

## Setup step (outside the image)

`stacks/blog/README.md` documents `scripts/set-password.sh` (on the host): `docker exec -it blog-web python3
/srv/editor/set_password.py` prompts the password (getpass, no echo) and writes `password.hash`. The first
container start without `password.hash` must still work: `/api/login` answers 503 "editor sin configurar: define
la contraseña con set-password". Provide the script inside the image (`/srv/editor/set_password.py`) and a host
wrapper `stacks/blog/set-password.sh`.

## Files

- `stacks/blog/app-src/editor/` → mounted/copied into the image at `/srv/editor/`: `server.py`, `publish.py` (if
  split), `set_password.py`; `admin/` → `/usr/share/nginx/admin/`.
- `Dockerfile`, `nginx.conf`, `entrypoint.sh`, compose (`volumes: ./data:/data`, keep `127.0.0.1:8085:80`).
- Update `scripts/publicar.mjs`: after rsync it must NOT break the editor — keep `/data` (bind mount, outside app-src).
  It can stay as is; just add to README that the container no longer needs a rebuild to publish posts.
- `README.md` in the repo + `stacks/blog/README.md`: how to set the password, how to write/publish in the editor,
  how the live swap works, how to roll back (`ln -sfn build-<old> /data/site/current`).

## Security checklist

- No path traversal: slug regex + `os.path.realpath` containment check for `/data/posts`.
- No shell interpolation: `subprocess.run([...], shell=False)`.
- No `eval`, no `exec`; JSON body ≤ 300 KB; wrong Content-Type → 415.
- Only bind 127.0.0.1:8096; nginx is the sole front.
- Cookies: HttpOnly, Secure, SameSite=Lax; HMAC with `secret.key` in `/data/editor/` (chmod 600).
- Login rate limit + generic error message ("contraseña incorrecta").
- `/api/*` never served from static root; `/data` not web-reachable (root is /data/site/current, which contains
  only the build).
- The blog's public HTML stays identical in structure to today (no admin hints, no extra JS).

## Acceptance (run these yourself)

1. `docker compose build` then `docker compose up -d` from `stacks/blog`; container healthy; `/` 200, `/admin/`
   200, `/api/session` 401 without cookie, `POST /api/login` with wrong password 401, right password → cookie.
2. With the cookie: `PUT /api/post` a new slug → after ~10-30 s `GET /api/status` says ok and
   `curl -s http://127.0.0.1:8085/blog/<slug>/` returns 200 with the post title, **without** `docker compose up`
   in between (prove it: `docker inspect -f '{{.State.StartedAt}}' blog-web` before and after is unchanged).
3. `GET /api/posts` lists the repo posts + the new one; the draft is present in the list but absent from the
   public build.
4. Roll back works: previous build dir still on disk; `ln -sfn` swap restores it.
5. No password or secret in git (`git grep` for 'password' shows only the script).
6. Browser check at 390px and 1280px, light and dark; sloplint on `/data/site/current` still 0 FAIL.
