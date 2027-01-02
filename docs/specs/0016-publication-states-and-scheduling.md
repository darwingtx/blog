# SPEC-16 — Saving never publishes: post publication states + scheduled publishing

## Context

Today every `PUT /api/post` (the **Guardar** button) saves the post into Neon and immediately triggers the
in-container Astro rebuild, so saving a published post changes the live site and saving a draft still runs
a build. Darwin wants:

- **Guardar** only saves the working copy; the public site does not change and no build runs.
- **Publicar** is the only action that makes a post's current working copy live (rebuild included).
- Every post has a visible **publication state**: `borrador` · `publicado` · `cambios_sin_publicar` ·
  `programado`.
- Posts can be **scheduled**: a local date/time (Medellín, browser local time converted to UTC) at which
  the saved working copy is published automatically, with no user action and no browser open.

The public site continues to be a static build produced by `_sync_posts()` + Astro from Neon
(`editor/publish.py`, `editor/server.py`, `admin/*`). Same conventions: Spanish UI copy, English docs and
identifiers, vanilla JS, strict CSP, light-only editor, no new dependencies.

## Semantics (source of truth)

New nullable columns on `posts` (idempotent migration, see §1):

- `published_raw TEXT` — the last **published** Markdown (what the public site must serve). `NULL` when the
  post was never published.
- `published_at TEXT` — ISO-8601 UTC timestamp (`YYYY-MM-DDTHH:MM:SSZ`) of the last publication.
- `scheduled_for TEXT` — ISO-8601 UTC timestamp of a pending scheduled publication, or `NULL`.

`raw` stays the working copy (what the editor edits). State is **derived** (never stored):

- `programado`: `scheduled_for IS NOT NULL` (regardless of previous state; a pending schedule always wins).
- `borrador`: `scheduled_for IS NULL` and `published_raw IS NULL`.
- `publicado`: `published_raw IS NOT NULL`, `raw == published_raw`, no pending schedule.
- `cambios_sin_publicar`: `published_raw IS NOT NULL`, `raw != published_raw`, no pending schedule.

Publishing a post:

- `published_raw = publishable_raw(raw)` — the working Markdown with its frontmatter `draft` forced to
  `false` (publishing means it is public, even if the Borrador checkbox is checked; `raw` is NOT modified).
  If the frontmatter has no `draft` line, add `draft: false` after the `title` line; if the raw has no
  frontmatter at all, leave it untouched.
- `published_at = now`, `scheduled_for = NULL`, insert a `post_revisions` row with `action = 'publish'`
  (or `'publish_scheduled'` for the automatic one) and `raw = published_raw`.
- Then the Astro rebuild runs and the site serves `published_raw` for that post.

Editing a published post (Guardar) only updates `raw` (and `updated_at`); `published_raw` stays, so the
site keeps serving the previous published version until **Publicar** is pressed again.

`_sync_posts()` must materialise **only** `published_raw` (active rows with `published_raw IS NOT NULL`)
into the Astro content directory: `borrador` posts (never published) and the unpublished edits of
`cambios_sin_publicar` posts are never written to the content directory. Deleting a post still triggers a
rebuild (it removes the page); `restore_post` behaves as before.

Scheduler: a daemon thread in the editor API process wakes every ~15 s, finds active posts with
`scheduled_for <= now (UTC)` and publishes each with the scheduled action (same rules as manual publish),
then triggers a single rebuild if any was published. It must survive restart (state in DB, so a schedule
whose time passed while the container was down publishes on the next tick after boot).

## 1. `editor/publish.py`

- `_DB_SCHEMA`: after the existing `CREATE TABLE IF NOT EXISTS posts (...)`, add idempotent column
  migrations:
  ```sql
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS published_raw TEXT;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS published_at  TEXT;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS scheduled_for TEXT;
  CREATE INDEX IF NOT EXISTS posts_scheduled_idx ON posts (scheduled_for) WHERE scheduled_for IS NOT NULL;
  ```
  (The schema bootstrap splits on `;` — keep every statement semicolon-separated.)
- One-time data migration `_migrate_publish_state(conn)` run during schema bootstrap, guarded by a `meta`
  key `publish_state_v1`: for every row `deleted_at IS NULL AND published_raw IS NULL` whose frontmatter
  `draft` is NOT true → set `published_raw = raw`, `published_at = COALESCE(updated_at, created_at)`.
  Rows with `draft: true` stay `borrador`. Delete nothing. Mark the meta key done.
- Helper `publishable_raw(raw: str) -> str` implementing the `draft: false` forcing described above (reuse
  the existing frontmatter helpers `split_frontmatter` / `parse_frontmatter`; do not reimplement YAML).
- Helper `post_state(row) -> str` (accepts a dict/mapping with `raw`, `published_raw`, `scheduled_for`)
  implementing the derived state above.
- `list_posts()` — keep every existing key and add `"state"`, `"published_at"` (str | None),
  `"scheduled_for"` (str | None). `read_post(slug)` — keep the existing return shape and expose the same
  metadata (extend the helper used by the API so `GET /api/post` includes `state`, `published_at`,
  `scheduled_for`).
- `write_post(slug, raw)` — unchanged except it must NOT touch `published_raw`/`published_at`/
  `scheduled_for` (it already only sets `raw`/`updated_at`; on create leave the three new columns NULL).
- New `publish_post(slug: str) -> dict` — validate slug; post must exist and be active (raise the existing
  `PostNotFoundError` if missing/deleted); one transaction: set `published_raw = publishable_raw(raw)`,
  `published_at = now`, `scheduled_for = NULL`, insert `post_revisions` (`action='publish'`, raw =
  published_raw); commit; return the post metadata (same shape as read_post metadata).
- New `schedule_post(slug: str, scheduled_for: Any) -> dict` — validate slug; post exists and active;
  `scheduled_for` is either `None`/empty string (clear the schedule) or a valid ISO-8601 timestamp string
  with timezone (`Z` or `±HH:MM`) that is in the future (raise `ValueError` with a Spanish message
  otherwise; normalize to UTC `YYYY-MM-DDTHH:MM:SSZ`). Update `scheduled_for`; return post metadata.
- New `publish_due_scheduled(now: str | None = None) -> list[str]` — `now` defaults to `iso_now()`; select
  active slugs with `scheduled_for IS NOT NULL AND scheduled_for <= %s ORDER BY scheduled_for`; publish
  each inside `_db_lock`/transaction with the manual-publish rules but `action='publish_scheduled'`;
  return the list of slugs published (do not trigger the build here — the caller does).
- `_sync_posts()`: write `<slug>.md` only for active posts with `published_raw IS NOT NULL`, using
  `published_raw` as the content. Nothing else changes in the pipeline.

## 2. `editor/server.py`

- `PUT /api/post` — **remove** the `publish.manager.trigger()` call: saving must not build. Response can
  keep `{"ok": true, "slug": ...}` (drop `"publish": "queued"` or set it only when a build was triggered —
  prefer dropping it).
- `POST /api/publish` — body `{"slug": "<slug>"}` required (400 if missing/invalid): call
  `publish.publish_post(slug)` then `publish.manager.trigger(slug)`; 200 `{"ok": true, "state": "publicado"}`;
  `PostNotFoundError` → 404. (Keep working with an empty body ONLY if no slug is required by nothing else
  — if the empty-body rebuild is not used by the UI, require the slug; simple is fine.)
- `POST /api/post/schedule` — body `{"slug": "...", "scheduled_for": "<ISO or null>"}`; call
  `publish.schedule_post(...)`; `ValueError` → 400 with the Spanish message; `PostNotFoundError` → 404;
  200 with the updated metadata (`{"ok": true, "state": ..., "scheduled_for": ...}`).
- `POST /api/post/delete` — keep triggering the rebuild (deleting changes the public site).
- Scheduler: in `main()` start a daemon thread that loops: sleep 15 s → try
  `slugs = publish.publish_due_scheduled()`; if `slugs`: log one line (`[editor] publicación programada:
  <slugs>`) and `publish.manager.trigger(slugs[0])`; catch and log exceptions (never log bodies/secrets)
  so the thread never dies. It must start alongside the existing publish manager and before/with nginx.
- JSON body limit / auth unchanged (all new routes inside the authenticated branch).

## 3. Editor UI (`admin/index.html`, `admin/editor.js`, `admin/editor.css`)

Light theme only, strict CSP, no inline handlers/styles, no deps.

### State badge
- Add a state badge `#post-state-badge` in the form actions row (next to Guardar/Publicar/Programar):
  text + CSS class per state: `Borrador` (neutral), `Publicado · <fecha local>` (green),
  `Cambios sin publicar` (yellow), `Programado · <fecha y hora local>` (blue). Use
  `toLocaleDateString('es-CO')` / `toLocaleString('es-CO')` on the UTC timestamps; no badge for an unsaved
  new post.
- Post list (`renderPostList`): show a small colored state badge per item (same labels, short form) so
  states are visible at a glance; keep the research indicator (`N fuentes` / `con notas`). Keep the
  `ES`/`EN` badge.
- Live preview: replace the old "Borrador · no visible en el sitio" rule (which only looked at the
  checkbox) with state-driven badges:
  - `borrador` → "Borrador · no visible en el sitio" (or the existing wording),
  - `cambios_sin_publicar` → "Cambios sin publicar · el sitio muestra la versión publicada",
  - `programado` → "Programado · se publicará <fecha local>",
  - `publicado` → no extra badge.
  The unchecked/checked Borrador checkbox keeps working for the raw frontmatter, but the preview badge
  follows the API state.

### Actions
- **Guardar** (`#save-btn`, Ctrl/Cmd+S): `PUT /api/post` only. Message `Guardado · HH:MM:SS` (no spinner,
  no status polling; the post becomes `cambios_sin_publicar` if it was already published). After saving,
  reload the post list (states changed) and the state badge.
- **Publicar** (`#publish-btn`): save the form first (`PUT /api/post`, same validation as Guardar), then
  `POST /api/publish {slug}`; show `Publicando…` with the existing spinner, then poll `/api/status` as
  today (`Publicado · HH:MM:SS` / `Error al publicar: …`); refresh list + state badge. If other posts in
  the list are `cambios_sin_publicar`, show a non-blocking note next to the message:
  `Otros N posts tienen cambios sin publicar`.
- **Programar** block in the form (`fieldset`/div `.schedule-controls`): label "Programar publicación",
  input `#f-schedule` (`type="datetime-local"`, step 60), button `#schedule-btn` "Programar" and button
  `#unschedule-btn` "Quitar programación" (visible only when the loaded post has `scheduled_for`).
  - Programar: requires an existing saved slug (if new, save first like Publicar), converts the local
    `datetime-local` value to a UTC ISO string (`new Date(value).toISOString()` → pass it; the server
    validates it is in the future) and calls `POST /api/post/schedule`; on success update badge/state,
    show `Programado · <fecha local>` and reload the list. Error (past date, invalid) → show the server
    message in the form status, keep the value.
  - Quitar programación: `POST /api/post/schedule {slug, scheduled_for: null}`.
  - Load: when a post is loaded, fill `#f-schedule` from `scheduled_for` converted to local
    `YYYY-MM-DDTHH:mm` (and clear for a new/unscheduled post).
  - Manual **Publicar** cancels a pending schedule server-side (state returned reflects it).
- Guardar must not clear the schedule; editing keeps the scheduled time (state stays `programado`).
- Keep `delete` confirm and behavior (it triggers a rebuild).
- Update `state` handling and `loadPosts`/`loadPost`/`refreshAfterChange` for the new fields without
  breaking the research/zettel tabs (SPEC-14/15) or their dirty guards.

### Status bar
Unchanged (shows build state); saves no longer cause it to spin.

### CSS
Extend `admin/editor.css` (light theme) for the state badges (neutral/green/yellow/blue), the schedule row
and the list badges; responsive at 390px.

## 4. Docs

- `README.md` (English): add a "Publication states and scheduled publishing (SPEC-16)" section explaining
  Guardar vs Publicar, the four states, `published_raw`, the scheduler thread and the API changes.
- `docs/README.md`: next free spec number becomes **0017**.

## Constraints

- Do NOT touch `src/`, `astro.config.mjs`, `package.json`, `public/`, `nginx.conf`, `entrypoint.sh`,
  `Dockerfile`.
- Do NOT commit or push; do NOT run docker or connect to any database; do NOT touch `data/editor`.
- Keep all SPEC-14/15 (research workspace, sources, zettelkasten) behavior intact.
- Run `npm run build`, `node --check admin/editor.js`, `python3 -m py_compile editor/publish.py
  editor/server.py` (skip and say so if the sandbox rejects it).

## Acceptance criteria

1. `PUT /api/post` no longer triggers a build; `POST /api/publish` with a slug does; delete still does.
2. Saving a never-published post leaves it `borrador` and it is not in the built site; publishing moves it
   to `publicado` and the page goes live with `draft: false` in the published copy.
3. Editing a `publicado` post (Guardar) turns its state into `cambios_sin_publicar`, the public page still
   serves the previous `published_raw`, and `Publicar` updates the page.
4. `POST /api/post/schedule` sets/clears `scheduled_for` (UTC normalized, future-only); `list_posts`/read
   post expose `state`, `published_at`, `scheduled_for`.
5. `publish_due_scheduled` publishes due posts with action `publish_scheduled`, clears `scheduled_for`, and
   the server thread triggers the rebuild; a due schedule publishes after a container restart too.
6. `_migrate_publish_state` runs once (meta key) and existing active published rows become
   `published_raw = raw` + `published_at`.
7. UI: state badge in form + list; Guardar shows `Guardado · HH:MM:SS` with no spinner/polling; Publicar
   saves + publishes + polls; Programar/Quitar programación work with local time conversion and validation
   errors shown; preview badge follows the state; research/zettel tabs keep working.
8. `npm run build` passes; docs updated.
