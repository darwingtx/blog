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
"""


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


def list_posts() -> list[dict[str, Any]]:
    conn = _connect()
    try:
        rows = conn.execute(
            "SELECT slug, raw, updated_at FROM posts WHERE deleted_at IS NULL"
        ).fetchall()
    finally:
        conn.close()
    items = [_post_meta(row["raw"], row["slug"], "db", row["updated_at"]) for row in rows]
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
            "SELECT slug, raw FROM posts WHERE deleted_at IS NULL ORDER BY slug"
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
                fh.write(row["raw"])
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