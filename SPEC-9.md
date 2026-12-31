# SPEC-9 — Posts stored in a database (SQLite under `/data`)

## Motivation

Until now posts lived in two places: repository posts (`src/content/blog/*.md`, copied into the image at
`/srv/repo-blog` and restored on every build) and editor posts (`/data/posts/<slug>.md`). Consequence: the
editor's **Eliminar** button failed with `400 no se pueden eliminar posts del repositorio` for any post
coming from the repo, and a deleted editor post reappeared if a copy existed in the image. On top of that,
content lived inside the container image instead of a persistent store.

Darwin's decision: **all posts are stored in a database, outside the container** (the `/data` bind mount),
and the editor can delete any post.

## Design

### 1. SQLite database (`<BLOG_DATA_DIR>/blog.db`)

- File `blog.db` inside `/data` (persistent volume `./data:/data`), managed with Python stdlib `sqlite3`
  (no new dependencies).
- On open: `PRAGMA journal_mode=WAL`, `PRAGMA busy_timeout=5000`, `PRAGMA foreign_keys=ON`.
- Schema (created with `CREATE TABLE IF NOT EXISTS` on first use):

```sql
CREATE TABLE IF NOT EXISTS posts (
  slug        TEXT PRIMARY KEY,
  raw         TEXT NOT NULL,
  created_at  TEXT NOT NULL,   -- ISO 8601 UTC
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT             -- NULL = active; timestamp = soft-deleted
);

CREATE TABLE IF NOT EXISTS post_revisions (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  slug      TEXT NOT NULL,
  raw       TEXT NOT NULL,
  saved_at  TEXT NOT NULL,
  action    TEXT NOT NULL      -- create | update | delete | restore
);

CREATE TABLE IF NOT EXISTS meta (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
```

- The database is the **single source of truth** for posts. The repository no longer stores posts
  (only `src/content/blog/.gitkeep` so the Astro collection exists).
- Connections: one fresh connection per operation (`sqlite3.connect(path, timeout=5)`); writes serialized
  with a module-level `threading.Lock`. Reads may skip the lock.
- The module's public API keeps its signatures (`list_posts`, `read_post`, `write_post`, `delete_post`,
  `is_draft_slug`, `validate_raw`, `status_payload`, `manager`, `ensure_dirs`, `ensure_state`).

### 2. Operation semantics

- `write_post(slug, raw)`: upsert. New slug → `created_at = updated_at = now`, `deleted_at = NULL`,
  `action = create`. Existing slug (active or deleted) → keep `created_at`, update `raw`/`updated_at`,
  clear `deleted_at` (saving a deleted slug again revives it), `action = update`. Every write appends the
  version to `post_revisions`.
- `delete_post(slug)`: **soft delete** of any existing active post (`deleted_at = now`) and stores the copy
  in `post_revisions` with `action = delete`. It never raises a "repository post" error. Unknown or
  already-deleted slug → `PostNotFoundError` (API answers 404).
- `restore_post(slug)`: clears `deleted_at` and logs `action = restore` in `post_revisions`. Available in
  `publish.py` (no new HTTP route; callable through `docker exec`).
- `read_post(slug)`: returns `("db", raw)` for active posts; `None` if missing or deleted.
- `list_posts()`: active posts only, same shape as before (`slug`, `title`, `date`, `draft`, `tags`,
  `source`, `updated`, plus the existing `lang`/`translationOf` fields), with `source = "db"`, sorted by
  `date` descending then `slug`.
- `is_draft_slug(slug)`: reads the frontmatter of the active post in the database.

### 3. Migrating existing data (once)

- Startup runs `_migrate_legacy()`: only when `meta['legacy_imported']` is missing, import every
  `/data/posts/<slug>.md` (valid slug) not already in `posts`, with `created_at`/`updated_at` = file mtime,
  `deleted_at = NULL`, and set `legacy_imported = 1`.
- Legacy files in `/data/posts/` stay untouched on disk (backup copy) but are **no longer read or copied
  into the build**.
- Repository posts are NOT imported from `/srv/repo-blog` (that path disappears; see section 4).

### 4. Publish pipeline

- `publish._sync_posts()` stops copying from `PRISTINE_BLOG_DIR`/`/srv/repo-blog`.
  Instead: delete the `*.md` files in `/app/src/content/blog/` and write one `<slug>.md` per active post in
  the database (same `raw` content). File name is `<slug>.md` (no date prefix, as editor posts already did).
- Remove the `PRISTINE_BLOG_DIR` constant and every mention of `/srv/repo-blog` in `publish.py`.
- In `Dockerfile`: drop the `COPY --from=build /app/src/content/blog /srv/repo-blog` line.
- The rest of the pipeline (Astro build, `build-<ts>`, `current` symlink, `state.json`, log, generated-page
  checks) is unchanged. A deleted post produces no page (`blog/<slug>/index.html` is gone after the rebuild)
  and nothing resurrects it on the next container boot.

### 5. Editor API (`server.py` / `admin/editor.js`)

- `POST /api/post/delete`: contract unchanged (`{"slug": ...}` → `200 {"ok": true, "slug", "publish": "queued"}`).
  The `RepoOnlyPostError` case no longer exists; remove that `except` and the class in `publish.py`.
- `admin/editor.js`:
  - `updateDeleteButton()`: **Eliminar** is enabled for any loaded post (`deleteBtn.disabled = !state.currentSlug`),
    with no repo/editor distinction and no explanatory `title`.
  - Remove the `state.currentSource === 'repo'` guard from the delete handler.
  - In the post list, replace `post.source === 'repo' ? chip 'del repo' : chip 'editor'` with a single chip
    reading `bd` (class `chip`).
- No new HTTP routes.

### 6. Documentation

- Update `README.md` (editor section, written in **English**): posts live in `/data/blog.db` (SQLite) and
  the editor deletes any post; `/data/posts/` remains only as a legacy copy.

## Acceptance criteria

Runnable with the service up, or by importing `publish.py` with `BLOG_DATA_DIR` pointing at a temporary
directory:

1. `python3 -c "import publish; publish.ensure_dirs()"` creates `<BLOG_DATA_DIR>/blog.db` with tables
   `posts`, `post_revisions`, `meta`.
2. `write_post("demo", valid_raw)` → `read_post("demo")` returns `("db", raw)`; `list_posts()` includes
   `demo` with `source == "db"`.
3. `delete_post("demo")` → `list_posts()` drops it, `read_post("demo")` is `None`, `posts.deleted_at` holds a
   timestamp and `post_revisions` keeps the version with `action='delete'`.
4. Calling `delete_post("demo")` again raises `PostNotFoundError` (API answers 404).
5. `write_post("demo", valid_raw_2)` after the delete revives it: `deleted_at` is `NULL` again and
   `created_at` is preserved.
6. A post imported from `/data/posts/` on first boot appears exactly once; deleting it and restarting the
   process does not bring it back (nor re-import it).
7. With posts in the database, `_sync_posts()` leaves exactly one `<slug>.md` per active post in
   `/app/src/content/blog/`, and none for deleted posts.
8. `grep -r "repo-blog" publish.py Dockerfile` returns nothing.
9. `npm run build` compiles with the collection empty (zero posts), with no errors.
10. In the editor (browser or curl with a session): **Eliminar** works on a post created in the database,
    the site stops serving it (`/blog/<slug>/` → 404) and keeps not serving it after a container restart.
