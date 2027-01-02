# blog.chewi.dev

Darwin Castaño's personal blog (`chewi`). It is an independent subdomain of [chewi.dev](https://chewi.dev)
with its own minimal, reading-focused look. It is built with Astro 7 and TypeScript, generated as a static
site, and shares the main site's palette (paper, ink, red, yellow, cyan and pink), with a light default
theme and a dark theme.

## Writing a post

Posts are no longer files in the repository: they live in a **Postgres database** on Neon, reached via the
`DATABASE_URL` environment variable (with `sslmode=require`), and are managed from the private editor at
`/admin`. The old SQLite file at `/data/blog.db` is legacy and is no longer used. On every publish the
build pipeline writes one `<slug>.md` per active post into `src/content/blog/` (inside the container) before
running Astro. The public URL is `/blog/<slug>/`.

A post is a Markdown body plus a YAML frontmatter block:

```yaml
---
title: "My title"
description: "Summary of up to 200 characters."
date: 2026-12-29
tags: ["infraestructura", "ia"]
draft: false
lang: "es"
translationOf: "slug-of-the-spanish-original" # English posts only
cover: "/optional/path.png" # optional
---

Post body in Markdown.
```

- `draft: true` removes the post completely from the production build (and from its routes, feeds and RSS).
- `tags` are lowercase with no spaces (use hyphens): `infraestructura`, `ia`, `llms`, `homelab`, `seguridad`.
- `lang` accepts `"es"` (default) or `"en"`.
- `translationOf` is only used on English posts: it is the slug of the Spanish original. Slugs are unique per
  language.
- Reading time is computed automatically at 200 words per minute.

### Database

- Connection: Neon Postgres (`solitary-star-46520873`, branch `production`) via the `DATABASE_URL`
  environment variable, including `sslmode=require`. The connection string is never hardcoded or logged.
- Legacy: `/data/blog.db` (SQLite) is kept only as a legacy artifact and is no longer read or written by the app.
- Tables: `posts` (slug, raw Markdown, `created_at`, `updated_at`, `deleted_at`), `post_revisions` (every
  save/delete/restore copy) and `meta` (schema flags such as `legacy_imported`).
- Deleting a post is a soft delete (`deleted_at`); the post disappears from the site and stays deleted across
  container restarts. `publish.restore_post(slug)` clears the flag if a deleted post is ever needed back.
- Legacy `/data/posts/*.md` files are imported once on first boot into Postgres and left on disk as a backup;
  they are no longer read or copied into builds.

## Bilingual: Spanish (default) and English

Spanish is the default language and carries no prefix. English lives under `/en/`. There are no automatic
redirects by IP, `Accept-Language` or cookies: the language switch is a visible, crawlable link in the header
(and, on translated posts, a highlighted link at the top of the article).

| Spanish | English |
| --- | --- |
| `/` | `/en/` |
| `/blog/` | `/en/blog/` |
| `/blog/<slug>/` | `/en/blog/<slug>/` |
| `/rss.xml` | `/en/rss.xml` |
| `/archivo/`, `/404` | — (Spanish only) |

The blog has no About page: `/about/` and `/en/about/` (with or without the trailing slash) are 301-redirected
to `https://chewi.dev/` by nginx.

Lists are language-pure: `/` and `/blog/` only show `lang: "es"` posts; `/en/` and `/en/blog/` only show
`lang: "en"` posts. English posts are written with `lang: "en"` and `translationOf: "<es-slug>"` when they
translate a Spanish post. When a pair exists, both pages emit reciprocal `hreflang` (`es`, `en`,
`x-default` → Spanish), each with its own `rel=canonical` and cross links to read the other language.

Every post also generates SEO and structured data: Open Graph/Twitter with a PNG `og:image`,
`BlogPosting` + `BreadcrumbList` in JSON-LD, and sitemap entries with `lastmod` (`updated` if present,
otherwise `date`) plus `xhtml:link` `hreflang` annotations that match the HTML. Posts with an SVG cover use
their PNG from `public/og/` as the social image.

## Covers and colour

Covers are optional. To add one:

- Use a 1200×630 (16:9) image at `public/covers/slug.svg` or `public/covers/slug.png`, for example
  `public/covers/cluster.svg`.
- Add `cover: "/covers/cluster.svg"` to the post frontmatter (or upload it from the editor). It must start
  with `/` (internal path); the schema rejects external URLs.
- With `cover`, the image appears on the index card, at the top of the article and as the post's
  `og:image`/`twitter:image` (absolute URL); without `cover`, `/og.png` is used.
- If the cover is `public/covers/<name>.svg`, `og:image` uses `public/og/<name>.png` when it exists,
  otherwise `/og.png`. `scripts/og-covers.sh`: after creating a new SVG cover, run it to generate its
  og:image PNG (uses Playwright Chrome; `CHROME_PATH` can be overridden).

All colours live in `src/styles/tokens.css` (no literal colours outside that file). Main tokens:

- Surfaces and ink: `--color-paper`, `--color-paper-2`, `--color-paper-3`, `--color-card`, `--color-ink`,
  `--color-ink-2`, `--color-muted`, `--color-rule`.
- Accent and states: `--color-accent` (red), `--color-accent-soft`, `--color-accent-ink`, `--color-focus`,
  `--color-highlight` (yellow, also used by `::selection`).
- Extra palette hues: `--color-cyan` (`#00d1ea`), `--color-pink` (`#ff2e88`), `--color-highlight`
  (`#ffe14d`). The `--tag-*` tint tokens remain defined in `tokens.css` for future use.
- Tags are **internal metadata only** (frontmatter, RSS categories, database): public pages no longer render
  tag chips, tag labels or tag pages, and the site is strictly chronological, newest post first. To query by
  tag, use the editor API (`GET /api/posts`) or the Postgres database (`DATABASE_URL`).

## Images and covers

Post images are uploaded from the private editor (`/admin/`, see `docs/specs/0007-image-uploads-cover-and-caption.md`):

- **Upload a cover**: in the **Portada** field, press **Subir portada** (PNG/JPG/WebP) or type an
  `/uploads/...` or `/covers/...` path. The field is saved as `cover` in the frontmatter and feeds the card,
  the article header and `og:image`. PNG/JPG at **1200×630** (16:9) is recommended.
- **Insert an image in the body**: press **Insertar imagen**, pick a file (or type a URL
  `/uploads/...`), add alt text and, optionally, a caption. The editor inserts the Markdown at the cursor.
- **Where files live**: uploads go to `/data/uploads/` (outside git, inside the stack's `./data:/data`
  volume) and nginx serves them directly, without authentication, at `/uploads/<file>`. They are not served
  from `public/`, so no image rebuild is needed to publish them.
- **Limits**: allowed types PNG, JPEG, WebP, GIF and SVG; maximum **5 MB** per file. The server checks
  `Content-Type`, magic bytes and size, then writes atomically with a unique name.
- **Captions**: in Markdown, `![alt](/uploads/x.png "caption")` renders as
  `<figure class="prose-figure"><img … loading="lazy" decoding="async"><figcaption>caption</figcaption></figure>`.
  Images without a title (or inside a link) render as a plain `<img>` with `loading="lazy"` and
  `decoding="async"`.
- **og:image**: `ogImageFor` in `src/lib/posts.ts` returns `{ url, type }`. No cover → `/og.png`
  (`image/png`); a `/covers/<name>.svg` cover → `/og/<name>.png` if it exists; a
  `/uploads/<file>.jpg|.jpeg|.png|.webp` cover is used as-is with its MIME; SVG covers from anywhere
  **never** become `og:image` and fall back to `/og.png` because social networks reject SVG. Other existing
  internal `public/` paths default to `image/png`.
- **SVG caveat**: uploading SVG is allowed for body images, but an SVG will never be the post's `og:image`.
  Use PNG/JPG/WebP for covers (or an SVG in `/covers/` with its matching PNG in `public/og/`).

## Local testing

Requires Node 22 or newer.

```bash
npm install
npm run dev
```

The dev server is available at `http://localhost:4321`. To check the production build:

```bash
npm run build
npm run preview
```

The build writes `dist/` with the static pages, RSS, `robots.txt` and sitemap.

## Private editor at `/admin`

The published site is still fully static (Astro + nginx), but the container also ships a password-protected
editor at **https://blog.chewi.dev/admin** to write and publish without rebuilding or restarting the
container.

- **Set the password** (once, on the host, with the `blog-web` container running):

  ```bash
  cd /opt/homelab/stacks/blog
  ./set-password.sh
  # equivalent to: docker exec -it blog-web python3 /srv/editor/set_password.py
  ```

  It prompts for the password without echo and writes `/data/editor/password.hash` (`scrypt` n=2^14, r=8,
  p=1, random 16-byte salt). If it does not exist yet, `/api/login` answers 503 explaining how to set it.
  The session cookie `blog_sid` is HttpOnly/Secure/SameSite=Lax (30 days) and signed with HMAC-SHA256 using
  `/data/editor/secret.key`. Secrets live only in `data/` on the host, never in git.
  `password.hash` is the owner's credential: tests and automation must never delete or overwrite it
  (use a throwaway `BLOG_DATA_DIR` instead). `/opt/homelab/scripts/backup.sh` backs up
  `password.hash` + `secret.key` daily as `configs/blog-editor-auth-<ts>.tar.gz` (600).

- **Write and publish**: open `/admin/`, press **Nuevo post** or pick one from the list; every post lives in
  Neon Postgres (`DATABASE_URL`) and carries the `bd` chip. Fill in title, slug, date, **Idioma** (`es`/`en`),
  **Traducción de** (Spanish original slug, `en` only; suggests existing ES slugs), description, tags, draft
  and Markdown. The list shows an `ES`/`EN` badge. Saving always writes `lang` and writes `translationOf`
  only when present and the language is `en`; the build checks `en/blog/<slug>/index.html` for English posts.
  The Markdown body has a formatting toolbar (H2/H3, bold, italic, strike, lists, quote, inline and fenced
  code, link, separator; Ctrl/Cmd+B and Ctrl/Cmd+I work in the textarea) and a live preview. **Guardar**
  (Ctrl/Cmd+S) calls `PUT /api/post` and only saves the working copy; **Publicar** saves the form, calls
  `POST /api/publish` with the slug and triggers the background build; **Eliminar** deletes any post (soft
  delete in the database, copy kept in `post_revisions`). `/data/posts/` remains only as a legacy copy:
  imported once at boot and never read or copied into builds again. While a build runs, the editor shows a
  spinner with `Publicando…` and `Estado: building`; when it settles the message becomes
  `Publicado · HH:MM:SS` (or `Error al publicar: …` on failure) and the bottom bar shows `Estado:` and
  `Último despliegue:`, refreshing every 2 s until the build finishes. See
  **Publication states and scheduled publishing (SPEC-16)** below for the four post states and scheduling.

- **Hot publishing**: the API (`editor/server.py`, Python 3 stdlib, listening only on `127.0.0.1:8096`)
  queues the build on a thread that regenerates `/app/src/content/blog/` with one `<slug>.md` per active
  published post in Neon Postgres (removing previous `.md` files), runs
  `node node_modules/astro/bin/astro.mjs build --outDir /app/dist.tmp` without `npm install`, copies the
  result to `/data/site/build-<ts>/`, checks the key routes and swaps the `/data/site/current` symlink
  atomically. nginx uses `root /data/site/current;`, so the new build is served immediately without
  restarting the container. If the build fails (`state.json` → `error`), the previous build stays live.
  Drafts and unpublished edits are listed in the editor but never written to the public content directory.

- **Rollback**: previous builds stay in `/data/site/build-<ts>/`; just
  `ln -sfn build-<previous-ts> /data/site/current` (on the host over `data/site/current` or via
  `docker exec blog-web ...`). The stack's `./data:/data` volume keeps everything even if the image is
  rebuilt.

- **Security**: slug validated (`^[a-z0-9]+(?:-[a-z0-9]+)*$`) and containment checked with `realpath`, JSON
  bodies ≤ 300 KB and mandatory `Content-Type: application/json` (415 otherwise), login rate limit of 5
  failed attempts per IP per 15 minutes (429 with `Retry-After`), `subprocess.run` with an argument list and
  `shell=False`, no `eval`/`exec`. nginx adds `X-Robots-Tag: noindex, nofollow` and `Cache-Control: no-store`
  on `/api`, and a strict CSP for `/admin` (external JS/CSS, no inline); public pages keep their structure
  and Astro's CSP.

- **Editor files**: `editor/server.py`, `editor/publish.py`, `editor/set_password.py` (image:
  `/srv/editor/`) and `admin/index.html`, `admin/editor.css`, `admin/editor.js` (image:
  `/usr/share/nginx/admin/`). `entrypoint.sh` prepares `/data`, starts the API in the background and execs
  nginx in the foreground.

## Research workspace (SPEC-14)

Every post in `/admin` has a private research workspace in the **Investigación** tab (next to **Artículo**).
Nothing in it is ever copied into the public build: `_sync_posts()` still writes only each active post's
`raw` Markdown to `src/content/blog/`, and research is stored only in Neon Postgres.

- **Notas de investigación**: a large Markdown notes field (`#r-notes`) with the same formatting toolbar as
  the article body (H2/H3, bold, italic, bullet/numbered lists, quote, inline code, link, separator;
  Ctrl/Cmd+B and Ctrl/Cmd+I work there too). Notes autosave with a ~1.2 s debounce, and can also be saved
  immediately with **Guardar notas** or Ctrl/Cmd+S while focus is inside the research panel. The status
  line shows `Guardando…`, `Guardado · HH:MM:SS` or `Error: <mensaje>`.
- **Fuentes**: a structured bibliography per article with **Título** (required), **URL**, **Tipo** (`web`,
  `paper`, `libro`, `video`, `repo`, `otro`), **Autores**, **Año**, **Estado** (`por_leer`, `leyendo`,
  `usado`, `descartado`), **Cita textual** and **Nota / para qué sirve**. Sources can be added, edited,
  deleted and filtered by status; each card can copy `[Título](url)` or insert it into the article body as
  a paragraph at the cursor (without saving the post). New sources record `accessed_on` with today's local
  date, and edits preserve it. Every source change is saved immediately with the whole document.
- **Lifecycle**: research is keyed by post slug and survives deleting the post. A brand-new unsaved post
  shows "Guarda el post primero para agregar investigación" until its first save assigns a slug. When a
  post slug is renamed, the editor calls `POST /api/research/move` so the notes, sources and revision
  history follow the new slug. The post list shows `con notas` and `N fuentes` chips when present.
- **API and storage**: authenticated routes `GET /api/research?slug=`, `PUT /api/research` (body up to
  512 KB) and `POST /api/research/move`; tables `research_docs`, `research_sources` (soft-deleted with
  `deleted_at`) and `research_revisions` (snapshots at most once per 300 s per slug, pruned to 50) are
  created idempotently by `_apply_schema()`. Notes and source text are never logged.

## Zettelkasten notes (SPEC-15)

The private editor also keeps a global Zettelkasten in the **Zettelkasten** tab (next to **Artículo** and
**Investigación**). It is reusable across posts, works even without a post loaded, and lives only in Neon
Postgres inside `/admin`: nothing about zettels is copied into the public build or exposed by any
unauthenticated route.

- **Atomic notes**: each note has a title and a Markdown body (`#z-title`, `#z-body`) with the same
  formatting toolbar as the article/research editors (H2/H3, bold, italic, lists, quote, inline code, link,
  separator; Ctrl/Cmd+B and Ctrl/Cmd+I work there). Notes autosave with a ~1.2 s debounce, can be saved
  immediately with **Guardar** or Ctrl/Cmd+S, and show `Guardando…`, `Guardado · HH:MM:SS` or
  `Error: <mensaje>`. The left column lists active notes ordered by `updated_at`, with a debounced search
  (`GET /api/zettels?q=`) across titles and bodies.
- **Wiki-links**: write `[[Título]]` inside any zettel body or inside a post's research notes. Links resolve
  case-insensitively against active zettel titles; if the title does not exist yet, an empty stub note is
  created automatically (`action = 'stub'`). Saving a zettel rebuilds its outgoing links;
  **Enlaces salientes** and **Notas que la enlazan** show clickable chips for links and backlinks.
- **Posts using each note**: saving research notes rebuilds that post's `zettel_posts` attachments from its
  `[[Título]]` links. A note's **Usada en posts** block lists those active posts (title with the slug in
  `title`), and the Investigación tab shows **Notas conectadas** chips that open the note in the
  Zettelkasten tab.
- **Rename propagation**: renaming an active note rewrites `[[Old title]]` occurrences (case-insensitive,
  preserving the rest of the text) in every other active zettel body and in every `research_docs.notes`,
  then resyncs links and post attachments. Title uniqueness among active notes is enforced case-insensitively
  and trimmed in code.
- **Delete semantics**: **Eliminar nota** soft-deletes the zettel (`deleted_at`), removes its link rows as
  source and target and its post attachments. Text elsewhere keeps the `[[Title]]` link as plain unresolved
  text; saving such a body again creates a fresh stub (accepted Zettelkasten behaviour). Deleted notes
  return 404.
- **API and storage**: authenticated routes `GET /api/zettels?q=`, `GET /api/zettel?id=`,
  `PUT /api/zettel` (`{id, title, body}`, JSON body up to 512 KB), `POST /api/zettel/delete` and the SPEC-14
  research routes (whose `read_research` response now includes `linked_zettels`; `POST /api/research/move`
  also moves `zettel_posts`). Tables `zettels`, `zettel_links`, `zettel_posts` and `zettel_revisions`
  (first snapshot plus throttled updates every ≥300 s, pruned to 50) are created idempotently by
  `_apply_schema()`. Note bodies and titles are never logged.

## Publication states and scheduled publishing (SPEC-16)

Saving never publishes. Every post keeps a working copy in `posts.raw` (what the editor edits) and a
published copy in `posts.published_raw` (what the public build serves), plus `published_at` and
`scheduled_for` UTC timestamps.

- **Guardar** (`PUT /api/post`) only saves `raw` and `updated_at`; it does not trigger a build. The public
  site keeps serving the previous `published_raw` and the message is `Guardado · HH:MM:SS` with no spinner
  or status polling.
- **Publicar** saves the form first, then calls `POST /api/publish` with `{slug}`. The server sets
  `published_raw = publishable_raw(raw)` (frontmatter `draft` forced to `false`; if there is no `draft`
  line it is added after `title`, and raw without frontmatter is left untouched), sets
  `published_at = now`, clears `scheduled_for`, inserts a `post_revisions` row (`action = 'publish'`) and
  starts the Astro rebuild. The working `raw` is not modified.
- **Four derived states** (never stored; exposed by `GET /api/posts` and `GET /api/post` as `state`,
  `published_at` and `scheduled_for`):
  - `borrador` — no `published_raw` and no pending schedule. Never written to the build.
  - `publicado` — `published_raw` exists and `raw == published_raw`, no pending schedule.
  - `cambios_sin_publicar` — `published_raw` exists and `raw != published_raw`, no pending schedule; only
    the old `published_raw` is built.
  - `programado` — `scheduled_for IS NOT NULL` (wins over the other states until published or cleared).
- **Programar** — `POST /api/post/schedule` with `{slug, scheduled_for}` accepts a future ISO-8601
  timestamp with timezone (`Z` or `±HH:MM`), normalizes it to UTC `YYYY-MM-DDTHH:MM:SSZ`, or clears it with
  `null`/empty string. Validation errors return 400 with a Spanish message; missing posts return 404. The
  editor converts the local `datetime-local` value to UTC. Manually publishing clears a pending schedule.
- **Scheduler** — the editor API starts a daemon thread (`editor/server.py`) that wakes every ~15 s, calls
  `publish.publish_due_scheduled()`, publishes due active posts with `action = 'publish_scheduled'` and
  triggers one rebuild if any were published. State lives in Postgres, so a schedule missed while the
  container was down publishes on the first tick after boot. Errors are logged without bodies or secrets
  and never kill the thread.
- **Storage migration** — `_DB_SCHEMA` idempotently adds `published_raw`, `published_at`, `scheduled_for`
  and the partial index `posts_scheduled_idx`; `_migrate_publish_state(conn)` runs once (meta key
  `publish_state_v1`) and seeds `published_raw = raw` and `published_at = COALESCE(updated_at, created_at)`
  for active rows whose frontmatter `draft` is not true. Deleting a post and `restore_post` keep their
  existing behaviour; delete still triggers a rebuild.
- **UI** — the form shows a state badge next to Guardar/Publicar and a **Programar publicación** block
  (`datetime-local` + Programar / Quitar programación), the post list shows compact colored state badges
  next to the `ES`/`EN` and research indicators, and the live preview shows state-driven badges (borrador,
  cambios sin publicar, programado). If other posts have unpublished changes after publishing, a
  non-blocking note reads `Otros N posts tienen cambios sin publicar`.

## Deploying

Code changes follow the repository flow: commit and `git push` to GitHub, then the server rebuilds the
Docker image and replaces the container. Posts written in `/admin` **no longer** need this flow: they live in
Neon Postgres (`DATABASE_URL`) and are published hot. The old `/data/blog.db` SQLite file is legacy.

```bash
git add .
git commit -m "New post: ..."
git push
```

The image is built with the included `Dockerfile` (`node:22-alpine` to build and `nginx:1.30-alpine` as
runtime, both pinned by digest). The build stage installs with `npm ci --ignore-scripts`; the final image
keeps nginx, python3, node (copied from the build), `/app` (sources + `node_modules`), `/srv/editor`,
`/usr/share/nginx/admin` and the initial `dist/` in `/usr/share/nginx/html`. `nginx.conf` applies gzip,
per-type caching, security headers (CSP with Astro's page script/style hashes on public pages,
`X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`), `server_tokens off`,
the custom 404 page and `try_files`, plus `/admin/` and the `/api/` proxy → `127.0.0.1:8096`. The canonical
domain is set in `astro.config.mjs` (`https://blog.chewi.dev`) and can be overridden with the `SITE_URL`
build variable; the build fails if `SITE_URL` is not a valid `https://` origin.

## One-command publish

```bash
npm run publicar -- "my-post"
# without an argument it uses "post: actualización del blog"
npm run publicar
```

`scripts/publicar.mjs` runs the whole flow:

1. Checks the directory is a git repo, on branch `main`, with no conflicts, no half-finished git operation
   and something to publish.
2. Runs `npm run build`.
3. Runs `git add -A`, commits with `post: <message>` (or `post: actualización del blog` with no argument) and
   `git push origin main`.
4. Syncs `src/`, `public/`, `admin/`, `editor/` and `docs/` with `rsync --delete` and copies
   `astro.config.mjs`, `Dockerfile`, `nginx.conf`, `package.json`, `package-lock.json`, `tsconfig.json`,
   `.dockerignore`, `README.md` and `entrypoint.sh` into `/opt/homelab/stacks/blog/app-src/`.
5. Bumps the `blog-web:1.0.N` tag in `/opt/homelab/stacks/blog/compose.yml` and runs `docker compose build`
   and `docker compose up -d` in `/opt/homelab/stacks/blog`.
6. Curls `http://127.0.0.1:8085/` and prints the HTTP status.

Any failure stops the process with a visible error. `publicar.mjs` only syncs `src/`, `public/`, `admin/`,
`editor/`, `docs/` and the configuration files into `app-src/`; the stack's `data/` volume (legacy
database, password, uploads, builds and state) stays out of it and is never touched. The specifications that drive the
project are `docs/specs/0001-initial-blog.md`, `docs/specs/0002-covers-and-colour.md`,
`docs/specs/0003-private-editor.md`, `docs/specs/0004-chronological-archive-and-theme.md`,
`docs/specs/0005-bilingual-seo-structured-data.md`,
`docs/specs/0007-image-uploads-cover-and-caption.md`,
`docs/specs/0008-light-editor-and-live-preview.md`, `docs/specs/0009-posts-in-sqlite.md`,
`docs/specs/0010-editor-status-markdown-toolbar-no-public-tags.md`, `docs/specs/0011-author-card.md`
and `docs/specs/0012-remove-about-redirect.md`.

## Structure

```
├── public/                  favicon.svg, og.png, icons, manifest, og/ and covers/
├── scripts/nuevo-post.mjs   CLI post generator
├── scripts/og-covers.sh     rasterizes SVG covers to 1200x630 PNG in public/og/
├── scripts/publicar.mjs     publish, sync and deploy in one command
├── editor/                  private editor API (Python 3 stdlib)
│   ├── server.py            HTTP 127.0.0.1:8096, auth, rate limit, /api/* routes
│   ├── publish.py           Postgres (Neon) posts, Astro build and atomic swap
│   └── set_password.py      writes /data/editor/password.hash (scrypt)
├── admin/                   editor UI (/usr/share/nginx/admin/)
├── entrypoint.sh            startup: /data, background API, nginx
├── docs/                    project documentation (docs-as-code)
│   ├── README.md            docs index, naming rule and old-to-new map
│   ├── specs/               numbered feature specifications in chronological order
│   │   ├── 0001-initial-blog.md
│   │   ├── 0002-covers-and-colour.md
│   │   ├── 0003-private-editor.md
│   │   ├── 0004-chronological-archive-and-theme.md
│   │   ├── 0005-bilingual-seo-structured-data.md
│   │   ├── 0007-image-uploads-cover-and-caption.md
│   │   ├── 0008-light-editor-and-live-preview.md
│   │   ├── 0009-posts-in-sqlite.md
│   │   ├── 0010-editor-status-markdown-toolbar-no-public-tags.md
│   │   ├── 0011-author-card.md
│   │   └── 0012-remove-about-redirect.md
│   └── security-audit.md    security and code quality audit
├── src/
│   ├── components/          Header, Footer, PostCard, PostView, AuthorCard, Prose, ThemeToggle
│   ├── content/blog/        build-time Markdown output (generated from the database)
│   ├── content.config.ts    blog collection and schema
│   ├── data/site.ts         name, author profile (site.author), descriptions, intros and links
│   ├── layouts/Base.astro   base HTML, SEO, JSON-LD, theme and progress bar
│   ├── lib/i18n.ts          typed es/en dictionary and t(lang, key) helper
│   ├── lib/posts.ts         loading, language filtering, dates and og:image
│   ├── lib/seo.ts           canonical, hreflang, URLs and JSON-LD
│   ├── pages/               ES: /, /blog/, /blog/[slug]/, /archivo/, /404,
│   │                        /rss.xml, /robots.txt; EN: /en/, /en/blog/,
│   │                        /en/blog/[slug]/, /en/rss.xml
│   └── styles/global.css    global styles and colour tokens
├── astro.config.mjs
├── Dockerfile
├── nginx.conf
└── package.json
```

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the development server |
| `npm run build` | Generates the static site in `dist/` |
| `npm run preview` | Serves the production build locally |
| `npm run nuevo-post -- "Title"` | Scaffolds a Markdown post file with base frontmatter |
| `npm run publicar -- "message"` | Builds, commits, pushes, syncs and deploys the blog |
| `/admin` (browser) | Private editor: write, save and publish posts hot |

## Author card

Every post page ends with `src/components/AuthorCard.astro`, an author card rendered by
`src/components/PostView.astro` after the article body and the previous/next and back links. It is not
included on index or archive pages. All of its content comes from the `site.author` block in
`src/data/site.ts` (name, local photo `/avatar-darwin.webp`, localized alt text and bio, and the ordered
links reusing `site.links`: GitHub, LinkedIn, Instagram (`@chewi_dw`), chewi.dev and email; the footer also
links GitHub and Instagram). The card uses only design tokens, has no inline styles or external requests,
and adapts to light and dark themes and narrow mobile widths.

## Design notes

- No external fonts and no CDN requests: only the system font stack and a minimal theme/reading-progress
  script.
- Light theme is always the default (never reads `prefers-color-scheme`); it only switches to dark when the
  visitor clicks the toggle. The choice is stored in `localStorage['theme']` and applied before first paint.
- 720px reading column, accessible, with visible focus links, a skip-to-content link and
  `prefers-reduced-motion` support.
