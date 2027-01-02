"""Publicación del blog: sincroniza posts del editor y reconstruye Astro en segundo plano.

Todo el módulo usa rutas absolutas dentro del contenedor y nunca ejecuta shell.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import stat
import subprocess
import tempfile
import threading
import time
import unicodedata
from datetime import datetime, timezone
from typing import Any

import psycopg
from psycopg.rows import dict_row

DATA_DIR = os.environ.get("BLOG_DATA_DIR", "/data")
APP_DIR = os.environ.get("BLOG_APP_DIR", "/app")
SITE_URL = "https://blog.chewi.dev"
PUBLIC_URL = "https://blog.chewi.dev/"

POSTS_DIR = os.path.join(DATA_DIR, "posts")
SITE_DIR = os.path.join(DATA_DIR, "site")
EDITOR_DIR = os.path.join(DATA_DIR, "editor")
UPLOADS_DIR = os.path.join(DATA_DIR, "uploads")
STATE_PATH = os.path.join(DATA_DIR, "state.json")
LOG_PATH = os.path.join(DATA_DIR, "editor.log")
CURRENT_LINK = os.path.join(SITE_DIR, "current")
BLOG_CONTENT_DIR = os.path.join(APP_DIR, "src", "content", "blog")
DIST_TMP = os.path.join(APP_DIR, "dist.tmp")

SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
DATE_PREFIX_RE = re.compile(r"^\d{4}-\d{2}-\d{2}-")
MAX_RAW_BYTES = 200 * 1024
REQUIRED_FIELDS = ("title", "date", "description")

ALLOWED_UPLOAD_TYPES = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/svg+xml": "svg",
}
UPLOAD_EXT_TYPES = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
    "gif": "image/gif",
    "svg": "image/svg+xml",
}

_state_lock = threading.Lock()
_db_lock = threading.Lock()
_schema_lock = threading.Lock()
_schema_ready = False


def ensure_dirs() -> None:
    for path in (DATA_DIR, POSTS_DIR, SITE_DIR, EDITOR_DIR, UPLOADS_DIR):
        os.makedirs(path, exist_ok=True)
    try:
        os.chmod(EDITOR_DIR, 0o700)
    except OSError:
        pass
    try:
        os.chmod(UPLOADS_DIR, 0o755)
    except OSError:
        pass
    _migrate_legacy()


# ---------------------------------------------------------------------------
# Subidas de imágenes: /data/uploads servido directamente por nginx
# ---------------------------------------------------------------------------

def _upload_slug(name: str) -> str:
    base = os.path.basename(name.replace("\\", "/"))
    stem = os.path.splitext(base)[0]
    ascii_stem = unicodedata.normalize("NFKD", stem).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_stem.lower()).strip("-")
    slug = slug[:60].strip("-")
    return slug or "image"


def verify_upload_magic(mime: str, data: bytes) -> bool:
    if mime == "image/png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if mime == "image/jpeg":
        return data.startswith(b"\xff\xd8\xff")
    if mime == "image/gif":
        return data.startswith(b"GIF87a") or data.startswith(b"GIF89a")
    if mime == "image/webp":
        return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    if mime == "image/svg+xml":
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            return False
        text = text.lstrip("\ufeff").lstrip()
        return (text.startswith("<svg") or text.startswith("<?xml")) and "<svg" in text
    return False


def save_upload(original_name: str, mime: str, data: bytes) -> dict[str, Any]:
    ensure_dirs()
    ext = ALLOWED_UPLOAD_TYPES[mime]
    slug = _upload_slug(original_name)
    while True:
        stored = f"{slug}-{secrets.token_hex(4)}.{ext}"
        final_path = os.path.join(UPLOADS_DIR, stored)
        if not os.path.exists(final_path):
            break
    fd, tmp = tempfile.mkstemp(prefix=".upload.", dir=UPLOADS_DIR)
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp, 0o644)
        os.replace(tmp, final_path)
    finally:
        if os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except OSError:
                pass
    return {
        "url": f"/uploads/{stored}",
        "name": stored,
        "original": original_name,
        "type": mime,
        "size": len(data),
    }


def list_uploads() -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    try:
        names = os.listdir(UPLOADS_DIR)
    except OSError:
        return items
    base = os.path.realpath(UPLOADS_DIR)
    for name in names:
        if name.startswith(".") or "/" in name or "\\" in name:
            continue
        ext = name.rsplit(".", 1)[1].lower() if "." in name else ""
        mime = UPLOAD_EXT_TYPES.get(ext)
        if not mime:
            continue
        path = os.path.join(UPLOADS_DIR, name)
        try:
            st = os.lstat(path)
        except OSError:
            continue
        if not stat.S_ISREG(st.st_mode):
            continue
        real = os.path.realpath(path)
        if not real.startswith(base + os.sep):
            continue
        items.append(
            {
                "name": name,
                "url": f"/uploads/{name}",
                "type": mime,
                "size": st.st_size,
                "modified": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(st.st_mtime)),
                "_mtime": st.st_mtime,
            }
        )
    items.sort(key=lambda item: (item["_mtime"], item["name"]), reverse=True)
    for item in items:
        item.pop("_mtime", None)
    return items


def iso_now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def atomic_write_json(path: str, obj: Any) -> None:
    directory = os.path.dirname(path) or "."
    os.makedirs(directory, exist_ok=True)
    tmp = os.path.join(directory, f".{os.path.basename(path)}.tmp.{os.getpid()}.{threading.get_ident()}")
    try:
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(obj, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except OSError:
                pass


def read_state() -> dict[str, Any]:
    try:
        with open(STATE_PATH, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        if isinstance(data, dict):
            return data
    except (OSError, ValueError):
        pass
    return {"build": None, "status": "error", "error": "estado no disponible", "started": None, "finished": None}


def ensure_state() -> None:
    ensure_dirs()
    if not os.path.exists(STATE_PATH):
        now = iso_now()
        atomic_write_json(
            STATE_PATH,
            {"build": "initial", "status": "ok", "error": None, "started": now, "finished": now},
        )
    if not os.path.exists(LOG_PATH):
        try:
            with open(LOG_PATH, "a", encoding="utf-8"):
                pass
        except OSError:
            pass


def log_publish(status: str, message: str) -> None:
    line = message.replace("\r", " ").replace("\n", " | ").strip()
    if len(line) > 2000:
        line = line[-2000:]
    stamp = iso_now()
    try:
        with open(LOG_PATH, "a", encoding="utf-8") as fh:
            fh.write(f"{stamp} {status} {line}\n")
    except OSError:
        pass


# ---------------------------------------------------------------------------
# Frontmatter (YAML mínimo, suficiente para el esquema del blog)
# ---------------------------------------------------------------------------

def split_frontmatter(raw: str) -> tuple[str | None, str]:
    text = raw.replace("\r\n", "\n").replace("\r", "\n")
    if text.startswith("\ufeff"):
        text = text[1:]
    lines = text.split("\n")
    if not lines or lines[0].strip() != "---":
        return None, text
    for index in range(1, len(lines)):
        if lines[index].strip() == "---":
            return "\n".join(lines[1:index]), "\n".join(lines[index + 1 :])
    return None, text


def _strip_comment(value: str) -> str:
    quote: str | None = None
    escaped = False
    for i, ch in enumerate(value):
        if escaped:
            escaped = False
            continue
        if ch == "\\" and quote == '"':
            escaped = True
            continue
        if quote:
            if ch == quote:
                quote = None
            continue
        if ch in ('"', "'"):
            quote = ch
        elif ch == "#" and (i == 0 or value[i - 1].isspace()):
            return value[:i].rstrip()
    return value.strip()


def _parse_scalar(value: str) -> str:
    value = _strip_comment(value.strip())
    if len(value) >= 2 and value[0] == '"' and value[-1] == '"':
        try:
            parsed = json.loads(value)
            if isinstance(parsed, str):
                return parsed
        except ValueError:
            pass
        return value[1:-1]
    if len(value) >= 2 and value[0] == "'" and value[-1] == "'":
        return value[1:-1].replace("''", "'")
    return value


def parse_frontmatter(raw: str) -> tuple[dict[str, Any] | None, str]:
    fm_text, body = split_frontmatter(raw)
    if fm_text is None:
        return None, body
    result: dict[str, Any] = {}
    for line in fm_text.split("\n"):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        match = re.match(r"^([A-Za-z0-9_-]+):(?:\s*(.*))?$", line)
        if not match:
            continue
        key = match.group(1)
        value = match.group(2) or ""
        result[key] = _parse_scalar(value)
    return result, body


def publishable_raw(raw: str) -> str:
    """Return the public copy of raw with frontmatter draft forced to false."""
    if not isinstance(raw, str):
        return raw
    text = raw.replace("\r\n", "\n").replace("\r", "\n")
    if text.startswith("\ufeff"):
        text = text[1:]
    fm_text, body = split_frontmatter(text)
    if fm_text is None:
        return raw
    lines = fm_text.split("\n") if fm_text else []
    draft_index: int | None = None
    for index, line in enumerate(lines):
        if re.match(r"^[ \t]*draft[ \t]*:", line):
            draft_index = index
            break
    if draft_index is not None:
        indent_match = re.match(r"^[ \t]*", lines[draft_index])
        indent = indent_match.group(0) if indent_match else ""
        lines[draft_index] = f"{indent}draft: false"
    else:
        insert_at = len(lines)
        for index, line in enumerate(lines):
            if re.match(r"^[ \t]*title[ \t]*:", line):
                insert_at = index + 1
                break
        lines.insert(insert_at, "draft: false")
    new_fm = "\n".join(lines)
    return f"---\n{new_fm}\n---\n{body}"


def _row_get(row: Any, key: str, default: Any = None) -> Any:
    if isinstance(row, dict):
        return row.get(key, default)
    try:
        return row[key]
    except (KeyError, IndexError, TypeError):
        try:
            return row.get(key, default)
        except AttributeError:
            return default


def post_state(row: Any) -> str:
    if _row_get(row, "scheduled_for") is not None:
        return "programado"
    published_raw = _row_get(row, "published_raw")
    if published_raw is None:
        return "borrador"
    if _row_get(row, "raw") == published_raw or publishable_raw(_row_get(row, "raw") or "") == published_raw:
        return "publicado"
    return "cambios_sin_publicar"


def _parse_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if value is None:
        return False
    return str(value).strip().lower() in ("true", "yes", "1", "on")


def _parse_tags(value: Any) -> list[str]:
    if isinstance(value, list):
        return [str(item) for item in value]
    if not isinstance(value, str) or not value.strip():
        return []
    text = _strip_comment(value.strip())
    if text.startswith("[") and text.endswith("]"):
        try:
            parsed = json.loads(text)
            if isinstance(parsed, list):
                return [str(item) for item in parsed]
        except ValueError:
            text = text[1:-1]
    tags = []
    for item in text.split(","):
        cleaned = _parse_scalar(item)
        if cleaned:
            tags.append(cleaned)
    return tags


def validate_raw(raw: Any) -> tuple[dict[str, Any] | None, str | None]:
    if not isinstance(raw, str):
        return None, "raw debe ser texto"
    if len(raw.encode("utf-8")) > MAX_RAW_BYTES:
        return None, "raw demasiado grande (máximo 200 KB)"
    fm_text, _body = split_frontmatter(raw)
    if fm_text is None:
        return None, "frontmatter inválido: debe estar delimitado por ---"
    fields, _ = parse_frontmatter(raw)
    if fields is None:
        return None, "frontmatter inválido: debe estar delimitado por ---"
    for required in REQUIRED_FIELDS:
        value = fields.get(required)
        if not isinstance(value, str) or not value.strip():
            return None, f"falta el campo obligatorio en frontmatter: {required}"
    lang = fields.get("lang")
    if lang not in (None, "") and str(lang).strip() not in ("es", "en"):
        return None, "lang inválido: usa es o en"
    translation_of = fields.get("translationOf")
    if translation_of not in (None, ""):
        if not SLUG_RE.fullmatch(str(translation_of).strip()):
            return None, "translationOf inválido: usa minúsculas, números y guiones"
    return fields, None


def derive_slug(filename: str) -> str:
    stem = filename[:-3] if filename.endswith(".md") else filename
    return DATE_PREFIX_RE.sub("", stem, count=1)


def _post_meta(raw: str, slug: str, source: str, updated_fallback: str) -> dict[str, Any]:
    fields, _ = parse_frontmatter(raw)
    fields = fields or {}
    title = fields.get("title")
    date = fields.get("date")
    updated = fields.get("updated")
    lang_value = fields.get("lang")
    lang = "en" if str(lang_value).strip().lower() == "en" else "es"
    translation_value = fields.get("translationOf")
    translation_of = str(translation_value).strip() if translation_value not in (None, "") else ""
    return {
        "slug": slug,
        "title": str(title) if title not in (None, "") else slug,
        "date": str(date) if date not in (None, "") else "",
        "draft": _parse_bool(fields.get("draft")),
        "tags": _parse_tags(fields.get("tags")),
        "lang": lang,
        "translationOf": translation_of,
        "source": source,
        "updated": str(updated) if updated not in (None, "") else updated_fallback,
    }


# ---------------------------------------------------------------------------
# Posts: Postgres (Neon) via DATABASE_URL
# ---------------------------------------------------------------------------

_DB_SCHEMA = """
CREATE TABLE IF NOT EXISTS posts (
  slug        TEXT PRIMARY KEY,
  raw         TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
ALTER TABLE posts ADD COLUMN IF NOT EXISTS published_raw TEXT;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS published_at  TEXT;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS scheduled_for TEXT;
CREATE INDEX IF NOT EXISTS posts_scheduled_idx ON posts (scheduled_for) WHERE scheduled_for IS NOT NULL;
CREATE TABLE IF NOT EXISTS post_revisions (
  id        BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  slug      TEXT NOT NULL,
  raw       TEXT NOT NULL,
  saved_at  TEXT NOT NULL,
  action    TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS post_revisions_slug_idx ON post_revisions (slug);
CREATE TABLE IF NOT EXISTS research_docs (
  slug       TEXT PRIMARY KEY,
  notes      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS research_sources (
  id          BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  slug        TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'web',
  title       TEXT NOT NULL,
  authors     TEXT NOT NULL DEFAULT '',
  year        TEXT NOT NULL DEFAULT '',
  url         TEXT NOT NULL DEFAULT '',
  accessed_on TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'por_leer',
  quote       TEXT NOT NULL DEFAULT '',
  annotation  TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX IF NOT EXISTS research_sources_slug_idx ON research_sources (slug);
CREATE TABLE IF NOT EXISTS research_revisions (
  id           BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  slug         TEXT NOT NULL,
  notes        TEXT NOT NULL,
  sources_json TEXT NOT NULL,
  saved_at     TEXT NOT NULL,
  action       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS research_revisions_slug_idx ON research_revisions (slug);
CREATE TABLE IF NOT EXISTS zettels (
  id         BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE TABLE IF NOT EXISTS zettel_links (
  source_id BIGINT NOT NULL,
  target_id BIGINT NOT NULL,
  PRIMARY KEY (source_id, target_id)
);
CREATE TABLE IF NOT EXISTS zettel_posts (
  zettel_id BIGINT NOT NULL,
  slug      TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (zettel_id, slug)
);
CREATE TABLE IF NOT EXISTS zettel_revisions (
  id        BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  zettel_id BIGINT NOT NULL,
  title     TEXT NOT NULL,
  body      TEXT NOT NULL,
  saved_at  TEXT NOT NULL,
  action    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS zettel_revisions_zettel_idx ON zettel_revisions (zettel_id);
"""

RESEARCH_KINDS = ("web", "paper", "libro", "video", "repo", "otro")
RESEARCH_STATUSES = ("por_leer", "leyendo", "usado", "descartado")
MAX_RESEARCH_NOTES = 100_000
MAX_RESEARCH_SOURCES = 200
RESEARCH_REVISION_INTERVAL = 300
RESEARCH_REVISION_KEEP = 50
_ACCESSED_ON_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

WIKILINK_RE = re.compile(r"\[\[([^\[\]\n]{1,120})\]\]")
ZETTEL_TITLE_MAX = 200
ZETTEL_BODY_MAX = 100_000
ZETTEL_REVISION_INTERVAL = 300
ZETTEL_REVISION_KEEP = 50
ZETTEL_SNIPPET_LENGTH = 160
ZETTEL_LIST_LIMIT = 200
ZETTEL_SEARCH_MAX = 100


def parse_wikilinks(text: str) -> list[str]:
    """Extract deduped, order-preserving wiki-link titles from Markdown text."""
    if not isinstance(text, str):
        return []
    seen: set[str] = set()
    titles: list[str] = []
    for match in WIKILINK_RE.finditer(text):
        title = match.group(1).strip()
        if not title:
            continue
        key = title.lower()
        if key in seen:
            continue
        seen.add(key)
        titles.append(title)
    return titles


def _migrate_publish_state(conn: psycopg.Connection) -> None:
    """One-time seed of published_raw for active posts that were already public."""
    marker = conn.execute(
        "SELECT 1 FROM meta WHERE key = %s", ("publish_state_v1",)
    ).fetchone()
    if marker is not None:
        return
    rows = conn.execute(
        "SELECT slug, raw FROM posts "
        "WHERE deleted_at IS NULL AND published_raw IS NULL"
    ).fetchall()
    for row in rows:
        fields, _ = parse_frontmatter(row["raw"])
        if fields is not None and _parse_bool(fields.get("draft")):
            continue
        conn.execute(
            "UPDATE posts SET published_raw = %s, "
            "published_at = COALESCE(updated_at, created_at) "
            "WHERE slug = %s AND published_raw IS NULL",
            (row["raw"], row["slug"]),
        )
    conn.execute(
        "INSERT INTO meta (key, value) VALUES (%s, %s) "
        "ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
        ("publish_state_v1", "1"),
    )
    conn.commit()


def _apply_schema(conn: psycopg.Connection) -> None:
    global _schema_ready
    if _schema_ready:
        return
    with _schema_lock:
        if _schema_ready:
            return
        for statement in _DB_SCHEMA.split(";"):
            statement = statement.strip()
            if statement:
                conn.execute(statement)
        _migrate_publish_state(conn)
        conn.commit()
        _schema_ready = True


def _connect() -> psycopg.Connection:
    database_url = os.environ.get("DATABASE_URL", "").strip()
    if not database_url:
        raise RuntimeError("DATABASE_URL no configurada")
    conn = psycopg.connect(database_url, connect_timeout=10, row_factory=dict_row)
    _apply_schema(conn)
    return conn


def _validate_slug(slug: str) -> str:
    if not isinstance(slug, str) or not SLUG_RE.fullmatch(slug):
        raise ValueError("slug inválido")
    return slug


def _migrate_legacy() -> None:
    """One-time import of legacy /data/posts/ files into the database."""
    with _db_lock:
        conn = _connect()
        try:
            marker = conn.execute(
                "SELECT 1 FROM meta WHERE key = %s", ("legacy_imported",)
            ).fetchone()
            if marker is not None:
                return
            if os.path.isdir(POSTS_DIR):
                for name in sorted(os.listdir(POSTS_DIR)):
                    if not name.endswith(".md"):
                        continue
                    slug = name[:-3]
                    if not SLUG_RE.fullmatch(slug):
                        continue
                    path = os.path.join(POSTS_DIR, name)
                    if not os.path.isfile(path):
                        continue
                    try:
                        with open(path, "r", encoding="utf-8", errors="replace") as fh:
                            raw = fh.read()
                        mtime = os.path.getmtime(path)
                    except OSError:
                        continue
                    stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(mtime))
                    conn.execute(
                        "INSERT INTO posts "
                        "(slug, raw, created_at, updated_at, deleted_at) "
                        "VALUES (%s, %s, %s, %s, NULL) "
                        "ON CONFLICT (slug) DO NOTHING",
                        (slug, raw, stamp, stamp),
                    )
            conn.execute(
                "INSERT INTO meta (key, value) VALUES (%s, %s) "
                "ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
                ("legacy_imported", "1"),
            )
            conn.commit()
        finally:
            conn.close()


def _post_metadata_from_row(row: Any) -> dict[str, Any]:
    item = _post_meta(
        _row_get(row, "raw", ""),
        _row_get(row, "slug", ""),
        "db",
        _row_get(row, "updated_at", "") or "",
    )
    item["state"] = post_state(row)
    item["published_at"] = _row_get(row, "published_at")
    item["scheduled_for"] = _row_get(row, "scheduled_for")
    item["has_notes"] = bool(_row_get(row, "has_notes", False))
    item["sources_count"] = int(_row_get(row, "sources_count", 0) or 0)
    return item


_POST_SELECT_SQL = (
    "SELECT p.slug, p.raw, p.updated_at, p.published_raw, p.published_at, p.scheduled_for, "
    "COALESCE(rd.notes, '') <> '' AS has_notes, "
    "COALESCE(src.cnt, 0) AS sources_count "
    "FROM posts p "
    "LEFT JOIN research_docs rd ON rd.slug = p.slug "
    "LEFT JOIN ("
    "  SELECT slug, COUNT(*) AS cnt FROM research_sources "
    "  WHERE deleted_at IS NULL GROUP BY slug"
    ") src ON src.slug = p.slug "
)


def list_posts() -> list[dict[str, Any]]:
    conn = _connect()
    try:
        rows = conn.execute(
            _POST_SELECT_SQL + "WHERE p.deleted_at IS NULL"
        ).fetchall()
    finally:
        conn.close()
    items = []
    for row in rows:
        items.append(_post_metadata_from_row(row))
    items.sort(key=lambda item: item["slug"])
    items.sort(key=lambda item: item.get("date") or "", reverse=True)
    return items


def read_post(slug: str) -> tuple[str, str] | None:
    _validate_slug(slug)
    conn = _connect()
    try:
        row = conn.execute(
            "SELECT raw FROM posts WHERE slug = %s AND deleted_at IS NULL", (slug,)
        ).fetchone()
    finally:
        conn.close()
    if row is None:
        return None
    return "db", row["raw"]


def read_post_detail(slug: str) -> dict[str, Any] | None:
    _validate_slug(slug)
    conn = _connect()
    try:
        row = conn.execute(
            _POST_SELECT_SQL + "WHERE p.slug = %s AND p.deleted_at IS NULL",
            (slug,),
        ).fetchone()
    finally:
        conn.close()
    if row is None:
        return None
    item = _post_metadata_from_row(row)
    item["raw"] = row["raw"]
    return item


def write_post(slug: str, raw: str) -> None:
    _validate_slug(slug)
    ensure_dirs()
    now = iso_now()
    with _db_lock:
        conn = _connect()
        try:
            existing = conn.execute(
                "SELECT created_at FROM posts WHERE slug = %s", (slug,)
            ).fetchone()
            if existing is None:
                action = "create"
                conn.execute(
                    "INSERT INTO posts (slug, raw, created_at, updated_at, deleted_at) "
                    "VALUES (%s, %s, %s, %s, NULL)",
                    (slug, raw, now, now),
                )
            else:
                action = "update"
                conn.execute(
                    "UPDATE posts SET raw = %s, updated_at = %s, deleted_at = NULL WHERE slug = %s",
                    (raw, now, slug),
                )
            conn.execute(
                "INSERT INTO post_revisions (slug, raw, saved_at, action) VALUES (%s, %s, %s, %s)",
                (slug, raw, now, action),
            )
            conn.commit()
        finally:
            conn.close()


class PostNotFoundError(Exception):
    pass


def delete_post(slug: str) -> None:
    _validate_slug(slug)
    ensure_dirs()
    now = iso_now()
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT raw FROM posts WHERE slug = %s AND deleted_at IS NULL", (slug,)
            ).fetchone()
            if row is None:
                raise PostNotFoundError("post no encontrado")
            conn.execute("UPDATE posts SET deleted_at = %s WHERE slug = %s", (now, slug))
            conn.execute(
                "INSERT INTO post_revisions (slug, raw, saved_at, action) VALUES (%s, %s, %s, %s)",
                (slug, row["raw"], now, "delete"),
            )
            conn.commit()
        finally:
            conn.close()


def restore_post(slug: str) -> None:
    _validate_slug(slug)
    ensure_dirs()
    now = iso_now()
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute("SELECT raw FROM posts WHERE slug = %s", (slug,)).fetchone()
            if row is None:
                raise PostNotFoundError("post no encontrado")
            conn.execute("UPDATE posts SET deleted_at = NULL WHERE slug = %s", (slug,))
            conn.execute(
                "INSERT INTO post_revisions (slug, raw, saved_at, action) VALUES (%s, %s, %s, %s)",
                (slug, row["raw"], now, "restore"),
            )
            conn.commit()
        finally:
            conn.close()


def publish_post(slug: str) -> dict[str, Any]:
    _validate_slug(slug)
    now = iso_now()
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT raw FROM posts WHERE slug = %s AND deleted_at IS NULL",
                (slug,),
            ).fetchone()
            if row is None:
                raise PostNotFoundError("post no encontrado")
            published_raw = publishable_raw(row["raw"])
            conn.execute(
                "UPDATE posts SET published_raw = %s, published_at = %s, "
                "scheduled_for = NULL WHERE slug = %s AND deleted_at IS NULL",
                (published_raw, now, slug),
            )
            conn.execute(
                "INSERT INTO post_revisions (slug, raw, saved_at, action) "
                "VALUES (%s, %s, %s, %s)",
                (slug, published_raw, now, "publish"),
            )
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()
    detail = read_post_detail(slug)
    if detail is None:
        raise PostNotFoundError("post no encontrado")
    detail.pop("raw", None)
    return detail


_SCHEDULE_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?"
    r"(?:Z|[+-]\d{2}:\d{2})$"
)


def _normalize_schedule(value: Any) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("fecha programada inválida")
    text = value.strip()
    if not text:
        return None
    if not _SCHEDULE_RE.fullmatch(text):
        raise ValueError(
            "fecha programada inválida: usa ISO-8601 con zona horaria (Z o ±HH:MM)"
        )
    iso_text = text[:-1] + "+00:00" if text.endswith("Z") else text
    try:
        parsed = datetime.fromisoformat(iso_text)
    except ValueError as exc:
        raise ValueError(
            "fecha programada inválida: usa ISO-8601 con zona horaria (Z o ±HH:MM)"
        ) from exc
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError(
            "fecha programada inválida: usa ISO-8601 con zona horaria (Z o ±HH:MM)"
        )
    if parsed <= datetime.now(timezone.utc):
        raise ValueError("la fecha programada debe estar en el futuro")
    utc = parsed.astimezone(timezone.utc).replace(microsecond=0)
    return utc.strftime("%Y-%m-%dT%H:%M:%SZ")


def schedule_post(slug: str, scheduled_for: Any) -> dict[str, Any]:
    _validate_slug(slug)
    normalized = _normalize_schedule(scheduled_for)
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT 1 FROM posts WHERE slug = %s AND deleted_at IS NULL",
                (slug,),
            ).fetchone()
            if row is None:
                raise PostNotFoundError("post no encontrado")
            conn.execute(
                "UPDATE posts SET scheduled_for = %s WHERE slug = %s AND deleted_at IS NULL",
                (normalized, slug),
            )
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()
    detail = read_post_detail(slug)
    if detail is None:
        raise PostNotFoundError("post no encontrado")
    detail.pop("raw", None)
    return detail


def publish_due_scheduled(now: str | None = None) -> list[str]:
    stamp = iso_now() if now is None else now
    published: list[str] = []
    with _db_lock:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT slug, raw FROM posts "
                "WHERE deleted_at IS NULL AND scheduled_for IS NOT NULL "
                "AND scheduled_for <= %s ORDER BY scheduled_for",
                (stamp,),
            ).fetchall()
            for row in rows:
                slug = row["slug"]
                published_raw = publishable_raw(row["raw"])
                conn.execute(
                    "UPDATE posts SET published_raw = %s, published_at = %s, "
                    "scheduled_for = NULL WHERE slug = %s AND deleted_at IS NULL",
                    (published_raw, stamp, slug),
                )
                conn.execute(
                    "INSERT INTO post_revisions (slug, raw, saved_at, action) "
                    "VALUES (%s, %s, %s, %s)",
                    (slug, published_raw, stamp, "publish_scheduled"),
                )
                published.append(slug)
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()
    return published


# ---------------------------------------------------------------------------
# Research workspace: notas y bibliografía por post
# ---------------------------------------------------------------------------

def _fetch_active_sources(conn: psycopg.Connection, slug: str) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT id, slug, kind, title, authors, year, url, accessed_on, status, "
        "quote, annotation, created_at, updated_at "
        "FROM research_sources "
        "WHERE slug = %s AND deleted_at IS NULL "
        "ORDER BY id ASC",
        (slug,),
    ).fetchall()
    return [dict(row) for row in rows]


def _fetch_linked_zettels(conn: psycopg.Connection, slug: str) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT DISTINCT z.id, z.title "
        "FROM zettel_posts zp "
        "JOIN zettels z ON z.id = zp.zettel_id "
        "WHERE zp.slug = %s AND z.deleted_at IS NULL "
        "ORDER BY z.title ASC, z.id ASC",
        (slug,),
    ).fetchall()
    return [{"id": row["id"], "title": row["title"]} for row in rows]


def _read_research_with_conn(conn: psycopg.Connection, slug: str) -> dict[str, Any]:
    doc = conn.execute(
        "SELECT notes, updated_at FROM research_docs WHERE slug = %s",
        (slug,),
    ).fetchone()
    sources = _fetch_active_sources(conn, slug)
    return {
        "slug": slug,
        "notes": doc["notes"] if doc is not None else "",
        "sources": sources,
        "updated_at": doc["updated_at"] if doc is not None else None,
        "linked_zettels": _fetch_linked_zettels(conn, slug),
    }


def read_research(slug: str) -> dict[str, Any]:
    _validate_slug(slug)
    conn = _connect()
    try:
        return _read_research_with_conn(conn, slug)
    finally:
        conn.close()


def _research_text(source: dict[str, Any], key: str, default: str = "") -> str:
    value = source.get(key, default)
    if value is None:
        return default
    if not isinstance(value, str):
        raise ValueError(f"el campo {key} de la fuente debe ser texto")
    return value


def _validate_research_source(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise ValueError("cada fuente debe ser un objeto")

    raw_title = raw.get("title")
    if not isinstance(raw_title, str) or not raw_title.strip():
        raise ValueError("el título de la fuente es obligatorio")
    title = raw_title.strip()
    if len(title) > 300:
        raise ValueError("el título de la fuente es demasiado largo (máximo 300)")

    kind = _research_text(raw, "kind", "web")
    if kind not in RESEARCH_KINDS:
        raise ValueError("tipo de fuente inválido")
    status = _research_text(raw, "status", "por_leer")
    if status not in RESEARCH_STATUSES:
        raise ValueError("estado de fuente inválido")

    authors = _research_text(raw, "authors", "")
    if len(authors) > 300:
        raise ValueError("demasiados autores (máximo 300)")
    year = _research_text(raw, "year", "")
    if len(year) > 12:
        raise ValueError("el año es demasiado largo (máximo 12)")
    url = _research_text(raw, "url", "")
    if len(url) > 2000:
        raise ValueError("la URL es demasiado larga (máximo 2000)")
    accessed_on = _research_text(raw, "accessed_on", "")
    if len(accessed_on) > 10:
        raise ValueError("fecha de acceso inválida (usa YYYY-MM-DD)")
    if accessed_on:
        if not _ACCESSED_ON_RE.fullmatch(accessed_on):
            raise ValueError("fecha de acceso inválida (usa YYYY-MM-DD)")
        try:
            datetime.strptime(accessed_on, "%Y-%m-%d")
        except ValueError as exc:
            raise ValueError("fecha de acceso inválida (usa YYYY-MM-DD)") from exc
    quote = _research_text(raw, "quote", "")
    if len(quote) > 5000:
        raise ValueError("la cita es demasiado larga (máximo 5000)")
    annotation = _research_text(raw, "annotation", "")
    if len(annotation) > 5000:
        raise ValueError("la nota es demasiado larga (máximo 5000)")

    source_id = raw.get("id")
    if source_id is not None:
        if isinstance(source_id, bool) or not isinstance(source_id, int):
            raise ValueError("id de fuente inválido")

    return {
        "id": source_id,
        "kind": kind,
        "title": title,
        "authors": authors,
        "year": year,
        "url": url,
        "accessed_on": accessed_on,
        "status": status,
        "quote": quote,
        "annotation": annotation,
    }


def _iso_epoch(value: Any) -> float | None:
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ")
    except ValueError:
        return None
    return parsed.replace(tzinfo=timezone.utc).timestamp()


def _sources_content_signature(raw_json: Any) -> str | None:
    """Normaliza el JSON de fuentes ignorando timestamps volátiles."""
    if not isinstance(raw_json, str):
        return None
    try:
        parsed = json.loads(raw_json)
    except ValueError:
        return None
    if not isinstance(parsed, list):
        return None
    normalized = []
    for item in parsed:
        if not isinstance(item, dict):
            return None
        normalized.append(
            {key: value for key, value in item.items() if key not in ("created_at", "updated_at")}
        )
    return json.dumps(normalized, ensure_ascii=False, sort_keys=True)


def write_research(slug: str, notes: Any, sources: Any) -> dict[str, Any]:
    _validate_slug(slug)
    if not isinstance(notes, str):
        raise ValueError("las notas deben ser texto")
    if len(notes) > MAX_RESEARCH_NOTES:
        raise ValueError("las notas son demasiado largas (máximo 100000 caracteres)")
    if not isinstance(sources, list):
        raise ValueError("las fuentes deben ser una lista de objetos")
    if len(sources) > MAX_RESEARCH_SOURCES:
        raise ValueError("demasiadas fuentes (máximo 200)")
    validated = [_validate_research_source(item) for item in sources]

    now = iso_now()
    with _db_lock:
        conn = _connect()
        try:
            conn.execute(
                "INSERT INTO research_docs (slug, notes, created_at, updated_at) "
                "VALUES (%s, %s, %s, %s) "
                "ON CONFLICT (slug) DO UPDATE "
                "SET notes = EXCLUDED.notes, updated_at = EXCLUDED.updated_at",
                (slug, notes, now, now),
            )
            _sync_zettel_posts(conn, slug, notes, now)

            existing_rows = conn.execute(
                "SELECT id FROM research_sources WHERE slug = %s AND deleted_at IS NULL",
                (slug,),
            ).fetchall()
            existing_ids = {row["id"] for row in existing_rows}
            kept_ids: set[int] = set()

            for source in validated:
                source_id = source["id"]
                values = (
                    source["kind"],
                    source["title"],
                    source["authors"],
                    source["year"],
                    source["url"],
                    source["accessed_on"],
                    source["status"],
                    source["quote"],
                    source["annotation"],
                    now,
                )
                if source_id is not None and source_id in existing_ids:
                    conn.execute(
                        "UPDATE research_sources SET "
                        "kind = %s, title = %s, authors = %s, year = %s, url = %s, "
                        "accessed_on = %s, status = %s, quote = %s, annotation = %s, "
                        "updated_at = %s "
                        "WHERE id = %s AND slug = %s",
                        values + (source_id, slug),
                    )
                    kept_ids.add(source_id)
                else:
                    inserted = conn.execute(
                        "INSERT INTO research_sources "
                        "(slug, kind, title, authors, year, url, accessed_on, status, "
                        "quote, annotation, created_at, updated_at) "
                        "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) "
                        "RETURNING id",
                        (slug,)
                        + (
                            source["kind"],
                            source["title"],
                            source["authors"],
                            source["year"],
                            source["url"],
                            source["accessed_on"],
                            source["status"],
                            source["quote"],
                            source["annotation"],
                            now,
                            now,
                        ),
                    ).fetchone()
                    if inserted is not None:
                        kept_ids.add(int(inserted["id"]))

            removed_ids = sorted(existing_ids - kept_ids)
            if removed_ids:
                conn.execute(
                    "UPDATE research_sources SET deleted_at = %s, updated_at = %s "
                    "WHERE slug = %s AND id = ANY(%s)",
                    (now, now, slug, removed_ids),
                )

            active_sources = _fetch_active_sources(conn, slug)
            sources_json = json.dumps(active_sources, ensure_ascii=False, sort_keys=True)

            latest = conn.execute(
                "SELECT notes, sources_json, saved_at FROM research_revisions "
                "WHERE slug = %s ORDER BY id DESC LIMIT 1",
                (slug,),
            ).fetchone()
            revision_action: str | None = None
            if latest is None:
                revision_action = "create"
            else:
                notes_changed = latest["notes"] != notes
                sources_changed = _sources_content_signature(
                    latest["sources_json"]
                ) != _sources_content_signature(sources_json)
                now_epoch = _iso_epoch(now)
                saved_epoch = _iso_epoch(latest["saved_at"])
                is_old = (
                    now_epoch is not None
                    and saved_epoch is not None
                    and (now_epoch - saved_epoch) >= RESEARCH_REVISION_INTERVAL
                )
                if (notes_changed or sources_changed) and is_old:
                    revision_action = "update"

            if revision_action is not None:
                conn.execute(
                    "INSERT INTO research_revisions "
                    "(slug, notes, sources_json, saved_at, action) "
                    "VALUES (%s, %s, %s, %s, %s)",
                    (slug, notes, sources_json, now, revision_action),
                )
                conn.execute(
                    "DELETE FROM research_revisions WHERE slug = %s AND id NOT IN ("
                    "SELECT id FROM research_revisions WHERE slug = %s "
                    "ORDER BY id DESC LIMIT %s)",
                    (slug, slug, RESEARCH_REVISION_KEEP),
                )

            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    return read_research(slug)


def move_research(old_slug: str, new_slug: str) -> None:
    _validate_slug(old_slug)
    _validate_slug(new_slug)
    if old_slug == new_slug:
        return
    with _db_lock:
        conn = _connect()
        try:
            target_doc = conn.execute(
                "SELECT 1 FROM research_docs WHERE slug = %s",
                (new_slug,),
            ).fetchone()
            if target_doc is not None:
                conn.execute("DELETE FROM research_docs WHERE slug = %s", (old_slug,))
            else:
                conn.execute(
                    "UPDATE research_docs SET slug = %s WHERE slug = %s",
                    (new_slug, old_slug),
                )
            conn.execute(
                "UPDATE research_sources SET slug = %s WHERE slug = %s",
                (new_slug, old_slug),
            )
            conn.execute(
                "UPDATE research_revisions SET slug = %s WHERE slug = %s",
                (new_slug, old_slug),
            )
            conn.execute(
                "UPDATE zettel_posts SET slug = %s WHERE slug = %s",
                (new_slug, old_slug),
            )
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()


# ---------------------------------------------------------------------------
# Zettelkasten: notas atómicas enlazadas con [[Título]]
# ---------------------------------------------------------------------------

class ZettelNotFoundError(Exception):
    pass


def _validate_zettel_id(zettel_id: Any) -> int:
    if isinstance(zettel_id, bool) or not isinstance(zettel_id, int):
        raise ValueError("id de nota inválido")
    return zettel_id


def _zettel_snippet(body: str) -> str:
    collapsed = re.sub(r"\s+", " ", body or "").strip()
    if len(collapsed) <= ZETTEL_SNIPPET_LENGTH:
        return collapsed
    return collapsed[:ZETTEL_SNIPPET_LENGTH].rstrip() + "…"


def _resolve_or_create_zettels(
    conn: psycopg.Connection, titles: list[str], now: str
) -> list[int]:
    """Resolve titles case-insensitively among active zettels, creating empty stubs."""
    ids: list[int] = []
    for raw_title in titles:
        title = raw_title.strip()
        if not title:
            continue
        row = conn.execute(
            "SELECT id FROM zettels WHERE lower(title) = lower(%s) "
            "AND deleted_at IS NULL ORDER BY id LIMIT 1",
            (title,),
        ).fetchone()
        if row is not None:
            ids.append(int(row["id"]))
            continue
        inserted = conn.execute(
            "INSERT INTO zettels (title, body, created_at, updated_at, deleted_at) "
            "VALUES (%s, %s, %s, %s, NULL) RETURNING id",
            (title, "", now, now),
        ).fetchone()
        zettel_id = int(inserted["id"])
        conn.execute(
            "INSERT INTO zettel_revisions (zettel_id, title, body, saved_at, action) "
            "VALUES (%s, %s, %s, %s, %s)",
            (zettel_id, title, "", now, "stub"),
        )
        ids.append(zettel_id)
    return ids


def _sync_zettel_links(
    conn: psycopg.Connection, zettel_id: int, body: str, now: str
) -> None:
    titles = parse_wikilinks(body)
    target_ids = _resolve_or_create_zettels(conn, titles, now)
    conn.execute("DELETE FROM zettel_links WHERE source_id = %s", (zettel_id,))
    for target_id in dict.fromkeys(target_ids):
        conn.execute(
            "INSERT INTO zettel_links (source_id, target_id) VALUES (%s, %s) "
            "ON CONFLICT (source_id, target_id) DO NOTHING",
            (zettel_id, target_id),
        )


def _sync_zettel_posts(
    conn: psycopg.Connection, slug: str, notes: str, now: str
) -> None:
    titles = parse_wikilinks(notes)
    zettel_ids = _resolve_or_create_zettels(conn, titles, now)
    conn.execute("DELETE FROM zettel_posts WHERE slug = %s", (slug,))
    for zettel_id in dict.fromkeys(zettel_ids):
        conn.execute(
            "INSERT INTO zettel_posts (zettel_id, slug, created_at) "
            "VALUES (%s, %s, %s) "
            "ON CONFLICT (zettel_id, slug) DO NOTHING",
            (zettel_id, slug, now),
        )


def list_zettels(q: str = "") -> list[dict[str, Any]]:
    if q is None:
        q = ""
    if not isinstance(q, str):
        raise ValueError("búsqueda inválida")
    query = q.strip()[:ZETTEL_SEARCH_MAX]
    params: list[Any] = []
    where = "WHERE z.deleted_at IS NULL"
    if query:
        escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        pattern = f"%{escaped}%"
        where += (
            " AND (z.title ILIKE %s ESCAPE '\\' OR z.body ILIKE %s ESCAPE '\\')"
        )
        params.extend([pattern, pattern])
    conn = _connect()
    try:
        rows = conn.execute(
            "SELECT z.id, z.title, z.body, z.updated_at, "
            "(SELECT COUNT(*) FROM zettel_links l "
            " JOIN zettels t ON t.id = l.target_id AND t.deleted_at IS NULL "
            " WHERE l.source_id = z.id) AS links_count, "
            "(SELECT COUNT(*) FROM zettel_links l "
            " JOIN zettels s ON s.id = l.source_id AND s.deleted_at IS NULL "
            " WHERE l.target_id = z.id) AS backlinks_count, "
            "(SELECT COUNT(*) FROM zettel_posts zp "
            " JOIN posts p ON p.slug = zp.slug AND p.deleted_at IS NULL "
            " WHERE zp.zettel_id = z.id) AS posts_count "
            "FROM zettels z "
            f"{where} "
            "ORDER BY z.updated_at DESC, z.id DESC "
            "LIMIT %s",
            tuple(params) + (ZETTEL_LIST_LIMIT,),
        ).fetchall()
    finally:
        conn.close()
    return [
        {
            "id": int(row["id"]),
            "title": row["title"],
            "updated_at": row["updated_at"],
            "snippet": _zettel_snippet(row["body"]),
            "links_count": int(row["links_count"] or 0),
            "backlinks_count": int(row["backlinks_count"] or 0),
            "posts_count": int(row["posts_count"] or 0),
        }
        for row in rows
    ]


def read_zettel(zettel_id: int) -> dict[str, Any]:
    note_id = _validate_zettel_id(zettel_id)
    conn = _connect()
    try:
        row = conn.execute(
            "SELECT id, title, body, created_at, updated_at FROM zettels "
            "WHERE id = %s AND deleted_at IS NULL",
            (note_id,),
        ).fetchone()
        if row is None:
            raise ZettelNotFoundError("nota no encontrada")
        link_rows = conn.execute(
            "SELECT z.id, z.title FROM zettel_links l "
            "JOIN zettels z ON z.id = l.target_id "
            "WHERE l.source_id = %s AND z.deleted_at IS NULL "
            "ORDER BY z.title ASC, z.id ASC",
            (note_id,),
        ).fetchall()
        backlink_rows = conn.execute(
            "SELECT DISTINCT z.id, z.title FROM zettel_links l "
            "JOIN zettels z ON z.id = l.source_id "
            "WHERE l.target_id = %s AND z.deleted_at IS NULL "
            "ORDER BY z.title ASC, z.id ASC",
            (note_id,),
        ).fetchall()
        post_rows = conn.execute(
            "SELECT p.slug, p.raw FROM zettel_posts zp "
            "JOIN posts p ON p.slug = zp.slug "
            "WHERE zp.zettel_id = %s AND p.deleted_at IS NULL "
            "ORDER BY p.slug ASC",
            (note_id,),
        ).fetchall()
        posts = []
        for post_row in post_rows:
            meta = _post_meta(post_row["raw"], post_row["slug"], "db", "")
            posts.append({"slug": post_row["slug"], "title": meta["title"]})
        return {
            "id": int(row["id"]),
            "title": row["title"],
            "body": row["body"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "links": [
                {"id": int(item["id"]), "title": item["title"]} for item in link_rows
            ],
            "backlinks": [
                {"id": int(item["id"]), "title": item["title"]}
                for item in backlink_rows
            ],
            "posts": posts,
        }
    finally:
        conn.close()


def write_zettel(
    zettel_id: int | None, title: Any, body: Any
) -> dict[str, Any]:
    if zettel_id is not None:
        zettel_id = _validate_zettel_id(zettel_id)
    if not isinstance(title, str):
        raise ValueError("el título es obligatorio")
    clean_title = title.strip()
    if not clean_title:
        raise ValueError("el título es obligatorio")
    if len(clean_title) > ZETTEL_TITLE_MAX:
        raise ValueError("el título es demasiado largo (máximo 200)")
    if not isinstance(body, str):
        raise ValueError("el cuerpo debe ser texto")
    if len(body) > ZETTEL_BODY_MAX:
        raise ValueError("el cuerpo es demasiado largo (máximo 100000 caracteres)")

    now = iso_now()
    with _db_lock:
        conn = _connect()
        try:
            old_row = None
            if zettel_id is not None:
                old_row = conn.execute(
                    "SELECT id, title, body FROM zettels "
                    "WHERE id = %s AND deleted_at IS NULL",
                    (zettel_id,),
                ).fetchone()
                if old_row is None:
                    raise ZettelNotFoundError("nota no encontrada")
                collision = conn.execute(
                    "SELECT id FROM zettels WHERE lower(title) = lower(%s) "
                    "AND deleted_at IS NULL AND id <> %s LIMIT 1",
                    (clean_title, zettel_id),
                ).fetchone()
            else:
                collision = conn.execute(
                    "SELECT id FROM zettels WHERE lower(title) = lower(%s) "
                    "AND deleted_at IS NULL LIMIT 1",
                    (clean_title,),
                ).fetchone()
            if collision is not None:
                raise ValueError("Ya existe una nota con ese título")

            if zettel_id is None:
                inserted = conn.execute(
                    "INSERT INTO zettels "
                    "(title, body, created_at, updated_at, deleted_at) "
                    "VALUES (%s, %s, %s, %s, NULL) RETURNING id",
                    (clean_title, body, now, now),
                ).fetchone()
                note_id = int(inserted["id"])
                action = "create"
            else:
                note_id = zettel_id
                old_title = old_row["title"]
                conn.execute(
                    "UPDATE zettels SET title = %s, body = %s, updated_at = %s "
                    "WHERE id = %s",
                    (clean_title, body, now, note_id),
                )
                action = "update"
                if old_title != clean_title:
                    rename_re = re.compile(
                        r"\[\[[ \t]*" + re.escape(old_title) + r"[ \t]*\]\]",
                        re.IGNORECASE,
                    )
                    other_rows = conn.execute(
                        "SELECT id, body FROM zettels "
                        "WHERE deleted_at IS NULL AND id <> %s",
                        (note_id,),
                    ).fetchall()
                    rewritten_zettels: list[tuple[int, str]] = []
                    for other in other_rows:
                        other_body = other["body"]
                        new_body = rename_re.sub(
                            lambda _match: f"[[{clean_title}]]", other_body
                        )
                        if new_body != other_body:
                            conn.execute(
                                "UPDATE zettels SET body = %s WHERE id = %s",
                                (new_body, other["id"]),
                            )
                            rewritten_zettels.append((int(other["id"]), new_body))
                    doc_rows = conn.execute(
                        "SELECT slug, notes FROM research_docs"
                    ).fetchall()
                    for doc_row in doc_rows:
                        old_notes = doc_row["notes"]
                        new_notes = rename_re.sub(
                            lambda _match: f"[[{clean_title}]]", old_notes
                        )
                        if new_notes != old_notes:
                            conn.execute(
                                "UPDATE research_docs SET notes = %s WHERE slug = %s",
                                (new_notes, doc_row["slug"]),
                            )
                            _sync_zettel_posts(
                                conn, doc_row["slug"], new_notes, now
                            )
                    for rewritten_id, rewritten_body in rewritten_zettels:
                        _sync_zettel_links(conn, rewritten_id, rewritten_body, now)

            _sync_zettel_links(conn, note_id, body, now)

            latest = conn.execute(
                "SELECT title, body, saved_at FROM zettel_revisions "
                "WHERE zettel_id = %s ORDER BY id DESC LIMIT 1",
                (note_id,),
            ).fetchone()
            revision_action: str | None = None
            if latest is None:
                revision_action = "create" if action == "create" else "update"
            else:
                changed = latest["title"] != clean_title or latest["body"] != body
                now_epoch = _iso_epoch(now)
                saved_epoch = _iso_epoch(latest["saved_at"])
                is_old = (
                    now_epoch is not None
                    and saved_epoch is not None
                    and (now_epoch - saved_epoch) >= ZETTEL_REVISION_INTERVAL
                )
                if changed and is_old:
                    revision_action = "update"
            if revision_action is not None:
                conn.execute(
                    "INSERT INTO zettel_revisions "
                    "(zettel_id, title, body, saved_at, action) "
                    "VALUES (%s, %s, %s, %s, %s)",
                    (note_id, clean_title, body, now, revision_action),
                )
                conn.execute(
                    "DELETE FROM zettel_revisions WHERE zettel_id = %s AND id NOT IN ("
                    "SELECT id FROM zettel_revisions WHERE zettel_id = %s "
                    "ORDER BY id DESC LIMIT %s)",
                    (note_id, note_id, ZETTEL_REVISION_KEEP),
                )
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    return read_zettel(note_id)


def delete_zettel(zettel_id: int) -> None:
    note_id = _validate_zettel_id(zettel_id)
    now = iso_now()
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT id FROM zettels WHERE id = %s AND deleted_at IS NULL",
                (note_id,),
            ).fetchone()
            if row is None:
                raise ZettelNotFoundError("nota no encontrada")
            conn.execute(
                "UPDATE zettels SET deleted_at = %s WHERE id = %s",
                (now, note_id),
            )
            conn.execute(
                "DELETE FROM zettel_links WHERE source_id = %s OR target_id = %s",
                (note_id, note_id),
            )
            conn.execute(
                "DELETE FROM zettel_posts WHERE zettel_id = %s",
                (note_id,),
            )
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()


def is_draft_slug(slug: str) -> bool:
    try:
        found = read_post(slug)
        if found is None:
            return False
        _source, raw = found
        fields, _ = parse_frontmatter(raw)
        return bool(fields and _parse_bool(fields.get("draft")))
    except (OSError, ValueError, psycopg.Error):
        return False


def post_lang(path: str) -> str:
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
            fields, _ = parse_frontmatter(fh.read())
    except OSError:
        return "es"
    if fields and str(fields.get("lang", "")).strip().lower() == "en":
        return "en"
    return "es"


# ---------------------------------------------------------------------------
# Pipeline de publicación
# ---------------------------------------------------------------------------

class PublishError(Exception):
    pass


def _sync_posts() -> None:
    """Regenerate /app/src/content/blog from the active posts in the database."""
    ensure_dirs()
    os.makedirs(APP_DIR, exist_ok=True)
    os.makedirs(BLOG_CONTENT_DIR, exist_ok=True)

    for name in os.listdir(BLOG_CONTENT_DIR):
        if not name.endswith(".md"):
            continue
        path = os.path.join(BLOG_CONTENT_DIR, name)
        if os.path.isfile(path) or os.path.islink(path):
            try:
                os.unlink(path)
            except OSError:
                pass

    conn = _connect()
    try:
        rows = conn.execute(
            "SELECT slug, published_raw FROM posts "
            "WHERE deleted_at IS NULL AND published_raw IS NOT NULL "
            "ORDER BY slug"
        ).fetchall()
    finally:
        conn.close()

    for row in rows:
        slug = row["slug"]
        if not isinstance(slug, str) or not SLUG_RE.fullmatch(slug):
            continue
        target = os.path.join(BLOG_CONTENT_DIR, f"{slug}.md")
        tmp = target + f".tmp.{os.getpid()}.{threading.get_ident()}"
        try:
            with open(tmp, "w", encoding="utf-8", newline="") as fh:
                fh.write(row["published_raw"])
                fh.flush()
                os.fsync(fh.fileno())
            os.chmod(tmp, 0o644)
            os.replace(tmp, target)
        finally:
            if os.path.exists(tmp):
                try:
                    os.unlink(tmp)
                except OSError:
                    pass


def _make_build_id() -> str:
    base = time.strftime("%Y%m%d-%H%M%S", time.gmtime())
    candidate = base
    counter = 2
    while os.path.exists(os.path.join(SITE_DIR, f"build-{candidate}")):
        candidate = f"{base}-{counter}"
        counter += 1
    return candidate


def _remove_path(path: str) -> None:
    try:
        if os.path.isdir(path) and not os.path.islink(path):
            shutil.rmtree(path)
        elif os.path.lexists(path):
            os.unlink(path)
    except OSError:
        pass


def _switch_current(build_id: str) -> None:
    target = f"build-{build_id}"
    tmp_link = os.path.join(SITE_DIR, f".current.tmp.{os.getpid()}.{threading.get_ident()}")
    _remove_path(tmp_link)
    os.symlink(target, tmp_link)
    try:
        os.replace(tmp_link, CURRENT_LINK)
    finally:
        if os.path.lexists(tmp_link):
            try:
                os.unlink(tmp_link)
            except OSError:
                pass


def _prune_builds(current_id: str, keep: int = 3) -> None:
    """Deja la build actual y hasta keep-1 anteriores; borra el resto de /data/site."""
    try:
        names = [
            n
            for n in os.listdir(SITE_DIR)
            if n.startswith("build-") and os.path.isdir(os.path.join(SITE_DIR, n))
        ]
    except OSError:
        return
    current = f"build-{current_id}"
    others = sorted(
        (n for n in names if n != current),
        key=lambda n: (0 if n == "build-initial" else 1, n),
    )
    for name in others[: max(0, len(others) - (keep - 1))]:
        _remove_path(os.path.join(SITE_DIR, name))


def _last_error(result: subprocess.CompletedProcess[str]) -> str:
    stderr = (result.stderr or "").strip()
    stdout = (result.stdout or "").strip()
    message = stderr or stdout or f"la build falló con código {result.returncode}"
    return message[-2000:]


def _run_pipeline(slugs: list[str]) -> None:
    ensure_dirs()
    build_id = _make_build_id()
    started = iso_now()
    with _state_lock:
        atomic_write_json(
            STATE_PATH,
            {"build": build_id, "status": "building", "error": None, "started": started, "finished": None},
        )

    build_dir = os.path.join(SITE_DIR, f"build-{build_id}")
    tmp_build_dir = os.path.join(SITE_DIR, f".tmp-build-{build_id}-{os.getpid()}-{threading.get_ident()}")
    copied = False
    try:
        _sync_posts()

        _remove_path(DIST_TMP)
        env = os.environ.copy()
        env["SITE_URL"] = SITE_URL
        env["ASTRO_TELEMETRY_DISABLED"] = "1"
        env["NO_COLOR"] = "1"
        cmd = ["node", "node_modules/astro/bin/astro.mjs", "build", "--outDir", DIST_TMP]
        try:
            result = subprocess.run(
                cmd,
                cwd=APP_DIR,
                env=env,
                shell=False,
                capture_output=True,
                text=True,
                timeout=300,
            )
        except subprocess.TimeoutExpired as exc:
            stderr = exc.stderr.decode("utf-8", "replace") if isinstance(exc.stderr, bytes) else (exc.stderr or "")
            raise PublishError(("la build excedió el tiempo límite\n" + stderr).strip()[-2000:]) from exc
        except OSError as exc:
            raise PublishError(f"no se pudo ejecutar node: {exc}") from exc

        if result.returncode != 0:
            raise PublishError(_last_error(result))
        if not os.path.isdir(DIST_TMP):
            raise PublishError("la build no generó el directorio de salida")

        _remove_path(tmp_build_dir)
        shutil.copytree(DIST_TMP, tmp_build_dir)
        _remove_path(DIST_TMP)
        if os.path.exists(build_dir):
            _remove_path(build_dir)
        os.replace(tmp_build_dir, build_dir)
        copied = True

        # Verificaciones mínimas antes de hacer el swap atómico.
        for rel in ("index.html", "blog/index.html"):
            if not os.path.isfile(os.path.join(build_dir, rel)):
                raise PublishError(f"la build no contiene {rel}")
        for slug in slugs:
            if not SLUG_RE.fullmatch(slug):
                continue
            if is_draft_slug(slug):
                continue
            post_file = os.path.join(BLOG_CONTENT_DIR, f"{slug}.md")
            if not os.path.isfile(post_file):
                continue
            if post_lang(post_file) == "en":
                expected_rel = f"en/blog/{slug}/index.html"
            else:
                expected_rel = f"blog/{slug}/index.html"
            if not os.path.isfile(os.path.join(build_dir, expected_rel)):
                raise PublishError(f"la build no contiene {expected_rel}")

        _switch_current(build_id)
        _prune_builds(build_id)
        finished = iso_now()
        with _state_lock:
            atomic_write_json(
                STATE_PATH,
                {"build": build_id, "status": "ok", "error": None, "started": started, "finished": finished},
            )
        log_publish("ok", f"build-{build_id} publicado")
    except Exception as exc:  # noqa: BLE001 - cualquier fallo debe dejar estado error
        message = str(exc).strip() or exc.__class__.__name__
        if len(message) > 2000:
            message = message[-2000:]
        if copied and os.path.isdir(build_dir):
            _remove_path(build_dir)
        finished = iso_now()
        with _state_lock:
            atomic_write_json(
                STATE_PATH,
                {"build": build_id, "status": "error", "error": message, "started": started, "finished": finished},
            )
        log_publish("error", message)
    finally:
        _remove_path(tmp_build_dir)
        _remove_path(DIST_TMP)


class PublishManager:
    """Un único hilo de publicación; si llegan peticiones durante una build, repite al terminar."""

    def __init__(self) -> None:
        self._cond = threading.Condition()
        self._pending = False
        self._pending_slugs: set[str] = set()
        self._started = False

    def start(self) -> None:
        with self._cond:
            if self._started:
                return
            worker = threading.Thread(target=self._worker, name="blog-publisher", daemon=True)
            self._started = True
            worker.start()

    def trigger(self, slug: str | None = None) -> None:
        self.start()
        with self._cond:
            self._pending = True
            if slug:
                self._pending_slugs.add(slug)
            self._cond.notify()

    def _worker(self) -> None:
        while True:
            with self._cond:
                while not self._pending:
                    self._cond.wait()
                self._pending = False
                slugs = sorted(self._pending_slugs)
                self._pending_slugs.clear()
            _run_pipeline(slugs)


manager = PublishManager()


def current_build() -> str | None:
    try:
        target = os.readlink(CURRENT_LINK)
        return os.path.basename(target.rstrip("/"))
    except OSError:
        return None


def status_payload() -> dict[str, Any]:
    state = read_state()
    payload = dict(state)
    payload["current_build"] = current_build()
    payload["url"] = PUBLIC_URL
    return payload