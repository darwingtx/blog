# SPEC-7 — Editor: uploading images, cover and text caption

Repo: `darwingtx/blog` (Astro 7 + TypeScript static site + private editor in Python stdlib). Work ONLY in this
worktree. Do NOT commit, push, run docker/compose or scripts/publicar.mjs. Run the checks at the end and report
the real output.

## Context / conventions

- Editor: `GET /admin/` serves `admin/index.html` + `admin/editor.css` + `admin/editor.js` (static, strict CSP
  `default-src 'self'` — no inline script/style, no external resources; `img-src 'self'` so `/uploads/...` loads
  in previews). API: `editor/server.py` (stdlib `ThreadingHTTPServer`, loopback 127.0.0.1:8096, proxied by
  nginx at `/api/`), publishing/business logic in `editor/publish.py`. Auth = cookie `blog_sid` (HMAC) already
  implemented: every `/api/*` route except `/api/session` and `/api/login` requires it (`self._is_authenticated()`).
  Persisted state lives under `/data` (env `BLOG_DATA_DIR`, default `/data`) which is a bind mount:
  `/data/posts/*.md`, `/data/site/`, `/data/editor/`, `/data/state.json`. The app copy is `/app`
  (env `BLOG_APP_DIR`), posts are rebuilt with `node node_modules/astro/bin/astro.mjs build --outDir …` in
  `publish._run_pipeline`; nginx serves `/data/site/current`.
- Frontmatter schema (`src/content.config.ts`): `cover` is `/^\//` (internal path starting with `/`) — so
  `/uploads/<file>` is already valid. `ogImageFor(post)` in `src/lib/posts.ts` currently maps
  `/covers/<name>.svg` → `/og/<name>.png` (rasterized) else `/og.png`. `public/` is baked into the image, so
  anything under `public/` needs a rebuild — that is why uploads MUST live under `/data/uploads` and be served
  by nginx from there, not from `public/`.
- The public site is chronological, Spanish by default with an `/en/` subtree, light theme by default, Hallmark CSS (never
  minify CSS, never edit the stamp, `node /home/chewi/build/hallmark/skills/hallmark/scripts/sloplint.mjs dist`
  must stay at 0 FAIL). Tags are internal only (not rendered as links).
- Do NOT add third-party dependencies (no npm packages, no multipart parser lib, no `cgi` module).

## 1. Upload API (`editor/server.py` + `editor/publish.py`)

New storage dir `UPLOADS_DIR = os.path.join(DATA_DIR, "uploads")`, created in `publish.ensure_dirs()`
(plus `os.chmod(0o755)` best-effort). Files there are world-readable by nginx (it serves them directly).

Endpoints (all require auth; 401 JSON otherwise):

- `POST /api/upload?name=<original-filename>` with the RAW file bytes as the request body and the browser
  `Content-Type` header (`image/png`, `image/jpeg`, `image/webp`, `image/gif`, `image/svg+xml`).
  - Reject (415) content types outside that allowlist; reject (400) missing/empty `name`; reject (413) bodies
    over 5 MB (`MAX_UPLOAD_BYTES = 5 * 1024 * 1024`; check `Content-Length` before reading and cap the read).
  - Verify magic bytes match the declared type before writing: PNG `\x89PNG\r\n\x1a\n`, JPEG `\xff\xd8\xff`,
    GIF `GIF87a`/`GIF89a`, WebP `RIFF....WEBP`, SVG: UTF-8 text whose first non-whitespace token is `<svg` or
    `<?xml` (and containing `<svg`). Mismatch → 400.
  - Stored name: ascii slug of the original stem (`[a-z0-9-]`, max 60 chars, fallback `image`) + `-` +
    `secrets.token_hex(4)` + canonical extension from the MIME (`png`, `jpg`, `webp`, `gif`, `svg`). Write to a
    temp file in `UPLOADS_DIR` then `os.replace` (atomic), chmod 0644.
  - Response 200 JSON: `{"url": "/uploads/<stored>", "name": "<stored>", "original": "<original>", "type": "<mime>", "size": <bytes>}`.
- `GET /api/uploads` → JSON array (newest first) of stored uploads:
  `[{"name", "url", "type", "size", "modified"}]`; only regular files with an allowed extension inside
  `UPLOADS_DIR` (never follow symlinks / path traversal).
- Keep the existing JSON endpoints' `MAX_BODY_BYTES` (300 KB) untouched — the upload endpoint must read the
  raw body itself, NOT via `_read_json_body()`. Errors use the existing `_send_error_json` shape.
- No delete endpoint needed.

## 2. nginx (`nginx.conf`)

- Add a `location /uploads/` block (before the generic rules; keep the existing `location ~ /\.` deny):
  `alias /data/uploads/;` (or root-free alias with trailing slash on both), `autoindex off;`, and because a
  location with its own `add_header` does not inherit server-level ones, declare inside it:
  `Cache-Control "public, max-age=604800"`, `X-Content-Type-Options nosniff`,
  `Content-Security-Policy "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox"`,
  `X-Frame-Options DENY`, `Referrer-Policy no-referrer`, all with `always`.
- In the `/api/` location raise `client_max_body_size` from `512k` to `6m` so a 5 MB upload passes.
- nginx types: make sure `.webp`/`.png`/`.jpg`/`.gif`/`.svg` are served with the right MIME (alpine nginx's
  default `mime.types` covers them; just confirm the location does not force text/plain).
- `/uploads/` must stay publicly reachable (no auth) — it is the public image host for posts.

## 3. Public site: cover + og:image

- `ogImageFor(post)` in `src/lib/posts.ts` must return BOTH url and mime type, e.g.
  `{ url: string; type: string }`:
  - no `cover` → `/og.png`, `image/png`;
  - `cover` = `/covers/<name>.svg` and `public/og/<name>.png` exists → `/og/<name>.png`, `image/png` (as today);
  - `cover` = `/uploads/<file>.png|.jpg|.jpeg|.webp` → use the cover itself with `image/png`, `image/jpeg`,
    `image/webp` (social networks accept raster; this is the recommended cover format);
  - `cover` = `/uploads/<file>.svg` or any other SVG → fall back to `/og.png`, `image/png` (socials reject SVG);
  - any other unknown path that exists → use it with `image/png` default; otherwise fallback `/og.png`.
- `Base.astro`: add prop `imageType?: string` default `'image/png'` and emit `og:image:type` with it (instead of
  the hard-coded `image/png`). `PostView.astro` passes the type from `ogImageFor`. Keep `og:image:width/height`
  1200/630 and the JSON-LD `image` using the same url.
- `cover` stays a frontmatter field; the editor writes `cover: "/uploads/..."` (or keeps whatever path is in the
  field, e.g. an existing `/covers/x.svg`).

## 4. Public site: body images with caption (figure/figcaption)

Goal: Markdown `![alt](/uploads/x.png "texto del pie")` renders as

```html
<figure class="prose-figure"><img src="/uploads/x.png" alt="alt" loading="lazy" decoding="async"><figcaption>texto del pie</figcaption></figure>
```

- Implement a tiny local remark/rehype plugin WITHOUT dependencies (define it inline in `astro.config.mjs` or in
  a small `.mjs` file under `src/lib/`): walk the hast tree; for every `img` element that has a `title` property
  and is NOT inside an `<a>`, replace it with a `figure` element (className `prose-figure`) containing the img
  (title removed, `loading: 'lazy'`, `decoding: 'async'` kept) and a `figcaption` whose text is the title.
  For every other `img` (including inside links) just add `loading: 'lazy'` and `decoding: 'async'` if missing.
  Wire it via `markdown: { rehypePlugins: [...] }` in `astro.config.mjs`.
- CSS (`src/styles/global.css`): `.prose figure` and `.prose figcaption` already exist — add `.prose-figure img
  { margin: 0; }` (the figure already carries the vertical margin; the generic `.prose img` margin would double
  it), ensure the image inside the figure keeps the border/radius look of `.prose img` (`width: auto`,
  `max-width: 100%`, `height: auto`), and style `figcaption` to read as a caption: muted, `--text-sm`, ~max-width
  readable, no walls of italics; keep the Hallmark aesthetic (tokens only, no new colors). sloplint must stay 0 FAIL.
- Existing posts (no `title` in image syntax) must render byte-identical to before except the added
  `loading="lazy" decoding="async"` attributes.

## 5. Admin UI (`admin/index.html`, `admin/editor.js`, `admin/editor.css`)

All UI text in Spanish. No inline JS/CSS (strict CSP). Keep the existing style classes (`btn`, `field`, …).

- **Cover** (in the meta grid, wide field): a text input `#f-cover` (placeholder `/uploads/... o /covers/...`)
  + `<datalist id="uploads-list">` populated from `GET /api/uploads` (value = `/uploads/<name>`, label = name),
  + a file input (`id="f-cover-file"`, `accept="image/png,image/jpeg,image/webp"`, hidden, triggered by a button
  "Subir portada"), a small preview `<img id="f-cover-preview">` (hidden when empty), and a "Quitar" button
  (`#f-cover-clear`) that clears the field. Uploading uses `/api/upload` (fetch raw body) and sets `#f-cover`
  to the returned `url` + refreshes preview + datalist. Hint text: "PNG/JPG 1200×630 recomendado; se usa como
  og:image al compartir".
- **Body — insert image with caption**: in the body field add a small toolbar row with a button "Insertar imagen"
  that opens an inline panel (no `alert`/`prompt`; a `<details>`/hidden div inside the form) with: file input
  (`accept="image/*"`), "Texto alternativo (alt)" input, "Pie de texto (opcional)" input, and buttons
  "Insertar" / "Cancelar". "Insertar": uploads via `/api/upload` (shows progress text "Subiendo…" and errors in
  `#form-msg`), then inserts into the textarea at the current selection:
  `![<alt>](/uploads/<name> "<pie>")` (omit the `"<pie>"` part when empty; replace any double quotes in alt/pie
  with `'`; ensure the image markdown sits on its own line with a blank line before/after). If the panel has no
  file chosen but an `/uploads/...` URL typed, also allow inserting that URL directly (optional nice-to-have).
- **Form serialization**: parse `cover` from frontmatter on load (add `'cover'` to the known-fields whitelist in
  the frontmatter parser so it does not end up in `extraLines`), write `cover: "<path>"` in the generated
  frontmatter ONLY when non-empty (order: title, description, date, tags, draft, lang, [translationOf], [cover]),
  keep `extraLines` behavior for unknown keys. Preview refreshes after load/save/clear.
- **Post list**: show a tiny "portada" indicator? (optional; skip if it clutters). Keep the ES/EN chip.
- Client-side checks: file size ≤ 5 MB and image MIME before uploading, with a clear Spanish error message in
  `#form-msg`.

## 6. Docs

- `README.md`: new section "Imágenes y portada" — how to upload from `/admin/`, where files live
  (`/data/uploads`, served at `/uploads/`, outside git, backed by the `/data` bind mount), allowed types/5 MB,
  cover recommendation (PNG/JPG 1200×630), how og:image picks the type (`ogImageFor`), caption syntax
  `![alt](/uploads/x.png "pie de texto")` → figure/figcaption, and the SVG caveat (uploads SVG is allowed but
  never used as og:image). Mention SPEC-7.
- `SPEC-7.md` (this file) is already referenced in `scripts/publicar.mjs` (verify the ARCHIVOS_COPIA list
  contains `SPEC-7.md`; add it if missing).

## 7. Acceptance checks (run and report)

1. `npm run build` clean. Create a temporary Markdown post (repo content dir) containing
   `![foto](/uploads/test.png "Un pie de texto")` and a second image without title; build and grep `dist/`:
   first renders `<figure class="prose-figure">` + `<figcaption>Un pie de texto</figcaption>` with the img
   inside (lazy/async, no title attr), second renders a plain `<img>` with lazy/async. Delete the temp post,
   rebuild clean. Also confirm the 3 real posts still build and their rendered Markdown images (if any) are
   unchanged apart from lazy/async.
2. `ogImageFor` behavior: unit-check via build of temp posts: cover `/covers/agentes.svg` → `/og/agentes.png`
   image/png; cover `/uploads/x.jpg` → `/uploads/x.jpg` image/jpeg; no cover → `/og.png` image/png. Remove temp
   files afterwards.
3. Server: start it against a temp data dir and run the real HTTP flow:
   `BLOG_DATA_DIR=/tmp/blogtest BLOG_APP_DIR=$PWD BLOG_EDITOR_PORT=18096 python3 editor/server.py &`,
   set a throwaway password with `set_password.py` (env BLOG_DATA_DIR too), login with curl to get `blog_sid`,
   then: `GET /api/uploads` → `[]`; `POST /api/upload?name=Foto Prueba.PNG` with a real 1×1 PNG body and
   `-H 'Content-Type: image/png'` → 200 with `/uploads/foto-prueba-<hex>.png`, file exists in
   `/tmp/blogtest/uploads` with 0644 and PNG magic; upload the SAME file again → different name (no overwrite);
   wrong type (`text/plain`) → 415; PNG header with wrong magic (text bytes) → 400; body > 5 MB → 413; no cookie
   → 401; `GET /api/uploads` lists the uploads. Kill the server, remove `/tmp/blogtest`.
4. `python3 -m py_compile editor/server.py editor/publish.py`; `node --check admin/editor.js`;
   `node /home/chewi/build/hallmark/skills/hallmark/scripts/sloplint.mjs dist` → 0 FAIL.
5. `nginx.conf`: `docker` is not available here — just keep the directive syntax valid (parent validates with a
   real build). Confirm no server-level add_header was removed.
6. Report the changed files and the diff stat.

## Out of scope

Delete/rename uploads, image resizing/optimisation, galleries, captions on covers, external image hosting, CDN,
Cloudflare settings, deployment.
