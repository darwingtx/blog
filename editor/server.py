#!/usr/bin/env python3
"""API privada del editor del blog (solo stdlib, escucha en 127.0.0.1:8096)."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, urlsplit

import publish

DATA_DIR = os.environ.get("BLOG_DATA_DIR", "/data")
EDITOR_DIR = os.path.join(DATA_DIR, "editor")
HASH_PATH = os.path.join(EDITOR_DIR, "password.hash")
SECRET_PATH = os.path.join(EDITOR_DIR, "secret.key")

LISTEN_HOST = "127.0.0.1"
LISTEN_PORT = int(os.environ.get("BLOG_EDITOR_PORT", "8096"))

SCRYPT_N = 2**14
SCRYPT_R = 8
SCRYPT_P = 1
HASH_BYTES = 32
COOKIE_NAME = "blog_sid"
COOKIE_MAX_AGE = 2592000  # 30 días
MAX_BODY_BYTES = 300 * 1024
MAX_RESEARCH_BODY_BYTES = 512 * 1024
MAX_UPLOAD_BYTES = 5 * 1024 * 1024
RATE_LIMIT_MAX = 5
RATE_LIMIT_WINDOW = 15 * 60

_secret_lock = threading.Lock()


def ensure_secret() -> bytes:
    with _secret_lock:
        publish.ensure_dirs()
        if not os.path.exists(SECRET_PATH):
            secret_hex = secrets.token_hex(32)
            fd, tmp = tempfile.mkstemp(prefix=".secret.", dir=EDITOR_DIR)
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as fh:
                    fh.write(secret_hex + "\n")
                    fh.flush()
                    os.fsync(fh.fileno())
                os.chmod(tmp, 0o600)
                os.replace(tmp, SECRET_PATH)
            finally:
                if os.path.exists(tmp):
                    try:
                        os.unlink(tmp)
                    except OSError:
                        pass
        try:
            os.chmod(SECRET_PATH, 0o600)
        except OSError:
            pass
        with open(SECRET_PATH, "r", encoding="utf-8") as fh:
            text = fh.read().strip()
    try:
        return bytes.fromhex(text)
    except ValueError:
        return text.encode("utf-8")


def _load_password_hash() -> tuple[bytes, bytes] | None:
    try:
        with open(HASH_PATH, "r", encoding="utf-8") as fh:
            line = fh.readline().strip()
    except OSError:
        return None
    parts = line.split("$")
    if len(parts) != 3 or parts[0] != "scrypt":
        return None
    try:
        salt = bytes.fromhex(parts[1])
        digest = bytes.fromhex(parts[2])
    except ValueError:
        return None
    if len(salt) < 16 or len(digest) != HASH_BYTES:
        return None
    return salt, digest


def password_configured() -> bool:
    return _load_password_hash() is not None


def verify_password(password: str) -> bool:
    stored = _load_password_hash()
    if stored is None:
        return False
    salt, expected = stored
    try:
        derived = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=SCRYPT_N,
            r=SCRYPT_R,
            p=SCRYPT_P,
            dklen=HASH_BYTES,
        )
    except (ValueError, MemoryError):
        return False
    return hmac.compare_digest(derived, expected)


def sign_session(expires_ts: int) -> str:
    signature = hmac.new(ensure_secret(), str(expires_ts).encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{expires_ts}.{signature}"


def verify_session(value: str | None) -> bool:
    if not value or "." not in value:
        return False
    expires_raw, signature = value.split(".", 1)
    try:
        expires_ts = int(expires_raw)
    except ValueError:
        return False
    now = int(time.time())
    if expires_ts <= now or expires_ts > now + COOKIE_MAX_AGE + 300:
        return False
    expected = hmac.new(ensure_secret(), str(expires_ts).encode("utf-8"), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)


class LoginRateLimiter:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._failures: dict[str, list[float]] = {}

    def _prune(self, ip: str, now: float) -> list[float]:
        recent = [ts for ts in self._failures.get(ip, []) if now - ts < RATE_LIMIT_WINDOW]
        if recent:
            self._failures[ip] = recent
        else:
            self._failures.pop(ip, None)
        return recent

    def retry_after(self, ip: str) -> int | None:
        now = time.time()
        with self._lock:
            recent = self._prune(ip, now)
            if len(recent) >= RATE_LIMIT_MAX:
                remaining = RATE_LIMIT_WINDOW - (now - recent[0])
                return max(1, int(remaining + 0.999))
        return None

    def record_failure(self, ip: str) -> None:
        now = time.time()
        with self._lock:
            recent = self._prune(ip, now)
            recent.append(now)
            self._failures[ip] = recent

    def clear(self, ip: str) -> None:
        with self._lock:
            self._failures.pop(ip, None)


rate_limiter = LoginRateLimiter()


class HttpError(Exception):
    def __init__(self, status: int, message: str, headers: dict[str, str] | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.message = message
        self.headers = headers or {}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "blog-editor"
    sys_version = ""

    def log_message(self, fmt: str, *args: Any) -> None:  # noqa: A003
        # Nunca se registra el cuerpo de la petición (p. ej. la contraseña).
        sys.stdout.write(f"[editor] {self.client_address[0]} {fmt % args}\n")
        sys.stdout.flush()

    def log_error(self, fmt: str, *args: Any) -> None:
        # No volcar nunca la línea cruda de una petición mal formada (podría ser un body).
        sys.stdout.write(f"[editor] {self.client_address[0]} petición mal formada\n")
        sys.stdout.flush()

    def version_string(self) -> str:
        return "blog-editor"

    # -- utilidades HTTP ----------------------------------------------------

    def _send_json(self, status: int, payload: Any, headers: dict[str, str] | None = None) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        if status >= 400:
            # Si no se leyó el body (401/413/415/429/503), cerrar evita que los bytes
            # pendientes se interpreten como otra petición y acaben en los logs.
            self.close_connection = True
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        if status >= 400:
            self.send_header("Connection", "close")
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def _send_error_json(self, status: int, message: str, headers: dict[str, str] | None = None) -> None:
        self._send_json(status, {"ok": False, "error": message}, headers)

    def _client_ip(self) -> str:
        forwarded = self.headers.get("X-Forwarded-For")
        if forwarded:
            first = forwarded.split(",")[0].strip()
            if first:
                return first
        real_ip = self.headers.get("X-Real-IP")
        if real_ip and real_ip.strip():
            return real_ip.strip()
        return self.client_address[0]

    def _cookies(self) -> dict[str, str]:
        result: dict[str, str] = {}
        raw = self.headers.get("Cookie", "")
        for part in raw.split(";"):
            part = part.strip()
            if "=" not in part:
                continue
            key, value = part.split("=", 1)
            result[key.strip()] = value.strip()
        return result

    def _is_authenticated(self) -> bool:
        return verify_session(self._cookies().get(COOKIE_NAME))

    def _read_json_body(
        self, *, allow_empty: bool = False, max_bytes: int = MAX_BODY_BYTES
    ) -> dict[str, Any]:
        content_length_raw = self.headers.get("Content-Length")
        try:
            length = int(content_length_raw) if content_length_raw is not None else 0
        except ValueError as exc:
            raise HttpError(400, "Content-Length inválido") from exc
        if length < 0:
            raise HttpError(400, "Content-Length inválido")
        if length > max_bytes:
            raise HttpError(413, f"cuerpo demasiado grande (máximo {max_bytes // 1024} KB)")
        content_type = (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
        if length == 0:
            if allow_empty:
                return {}
            if content_type != "application/json":
                raise HttpError(415, "Content-Type debe ser application/json")
            raise HttpError(400, "cuerpo JSON requerido")
        if content_type != "application/json":
            raise HttpError(415, "Content-Type debe ser application/json")
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError) as exc:
            raise HttpError(400, "JSON inválido") from exc
        if not isinstance(data, dict):
            raise HttpError(400, "el cuerpo JSON debe ser un objeto")
        return data

    # -- rutas --------------------------------------------------------------

    def _route(self) -> tuple[str, dict[str, list[str]]]:
        parsed = urlsplit(self.path)
        return parsed.path, parse_qs(parsed.query, keep_blank_values=True)

    def do_GET(self) -> None:  # noqa: N802
        try:
            self._handle_get()
        except HttpError as exc:
            self._send_error_json(exc.status, exc.message, exc.headers)
        except Exception:  # noqa: BLE001
            self._send_error_json(500, "error interno")

    def do_POST(self) -> None:  # noqa: N802
        try:
            self._handle_post()
        except HttpError as exc:
            self._send_error_json(exc.status, exc.message, exc.headers)
        except Exception:  # noqa: BLE001
            self._send_error_json(500, "error interno")

    def do_PUT(self) -> None:  # noqa: N802
        try:
            self._handle_put()
        except HttpError as exc:
            self._send_error_json(exc.status, exc.message, exc.headers)
        except Exception:  # noqa: BLE001
            self._send_error_json(500, "error interno")

    def _dispatch_other(self) -> None:
        path, _ = self._route()
        if path.startswith("/api/"):
            self._send_error_json(405, "método no permitido")
        else:
            self._send_error_json(404, "no encontrado")

    def do_DELETE(self) -> None:  # noqa: N802
        self._dispatch_other()

    def do_PATCH(self) -> None:  # noqa: N802
        self._dispatch_other()

    def do_HEAD(self) -> None:  # noqa: N802
        self._dispatch_other()

    def _handle_get(self) -> None:
        path, query = self._route()
        if path == "/api/session":
            if self._is_authenticated():
                self._send_json(200, {"ok": True})
            else:
                self._send_error_json(401, "no autorizado")
            return
        if path == "/api/login" or path == "/api/logout":
            self._send_error_json(405, "método no permitido")
            return
        if not path.startswith("/api/"):
            self._send_error_json(404, "no encontrado")
            return
        if not self._is_authenticated():
            self._send_error_json(401, "no autorizado")
            return

        if path == "/api/posts":
            self._send_json(200, publish.list_posts())
            return
        if path == "/api/post":
            slug = (query.get("slug") or [""])[0]
            try:
                detail = publish.read_post_detail(slug)
            except ValueError:
                raise HttpError(400, "slug inválido")
            if detail is None:
                self._send_error_json(404, "post no encontrado")
                return
            self._send_json(200, detail)
            return
        if path == "/api/research":
            slug = (query.get("slug") or [""])[0]
            try:
                payload = publish.read_research(slug)
            except ValueError:
                raise HttpError(400, "slug inválido")
            self._send_json(200, payload)
            return
        if path == "/api/zettels":
            q = (query.get("q") or [""])[0]
            try:
                zettels = publish.list_zettels(q)
            except ValueError as exc:
                raise HttpError(400, str(exc))
            self._send_json(200, {"zettels": zettels})
            return
        if path == "/api/zettel":
            raw_id = (query.get("id") or [""])[0]
            try:
                zettel_id = int(raw_id)
            except (TypeError, ValueError):
                raise HttpError(400, "id inválido")
            if zettel_id <= 0:
                raise HttpError(400, "id inválido")
            try:
                payload = publish.read_zettel(zettel_id)
            except publish.ZettelNotFoundError:
                self._send_error_json(404, "nota no encontrada")
                return
            except ValueError as exc:
                raise HttpError(400, str(exc))
            self._send_json(200, payload)
            return
        if path == "/api/status":
            self._send_json(200, publish.status_payload())
            return
        if path == "/api/uploads":
            self._send_json(200, publish.list_uploads())
            return
        self._send_error_json(404, "no encontrado")

    def _handle_post(self) -> None:
        path, query = self._route()
        if path == "/api/login":
            self._handle_login()
            return
        if path == "/api/logout":
            self._handle_logout()
            return
        if not path.startswith("/api/"):
            self._send_error_json(404, "no encontrado")
            return
        if not self._is_authenticated():
            self._send_error_json(401, "no autorizado")
            return

        if path == "/api/upload":
            self._handle_upload(query)
            return
        if path == "/api/post/delete":
            data = self._read_json_body()
            slug = data.get("slug")
            if not isinstance(slug, str):
                raise HttpError(400, "slug requerido")
            try:
                publish.delete_post(slug)
            except ValueError:
                raise HttpError(400, "slug inválido")
            except publish.PostNotFoundError as exc:
                self._send_error_json(404, str(exc))
                return
            publish.manager.trigger()
            self._send_json(200, {"ok": True, "slug": slug, "publish": "queued"})
            return
        if path == "/api/research/move":
            data = self._read_json_body(max_bytes=MAX_RESEARCH_BODY_BYTES)
            old_slug = data.get("from")
            new_slug = data.get("to")
            try:
                publish.move_research(old_slug, new_slug)
            except ValueError as exc:
                raise HttpError(400, str(exc))
            self._send_json(200, {"ok": True})
            return
        if path == "/api/zettel/delete":
            data = self._read_json_body(max_bytes=MAX_RESEARCH_BODY_BYTES)
            zettel_id = data.get("id")
            if (
                isinstance(zettel_id, bool)
                or not isinstance(zettel_id, int)
                or zettel_id <= 0
            ):
                raise HttpError(400, "id inválido")
            try:
                publish.delete_zettel(zettel_id)
            except publish.ZettelNotFoundError:
                self._send_error_json(404, "nota no encontrada")
                return
            except ValueError as exc:
                raise HttpError(400, str(exc))
            self._send_json(200, {"ok": True})
            return
        if path == "/api/publish":
            data = self._read_json_body()
            slug = data.get("slug")
            if not isinstance(slug, str) or not publish.SLUG_RE.fullmatch(slug):
                raise HttpError(400, "slug inválido")
            try:
                publish.publish_post(slug)
            except ValueError:
                raise HttpError(400, "slug inválido")
            except publish.PostNotFoundError as exc:
                self._send_error_json(404, str(exc))
                return
            publish.manager.trigger(slug)
            self._send_json(200, {"ok": True, "state": "publicado"})
            return
        if path == "/api/post/schedule":
            data = self._read_json_body()
            slug = data.get("slug")
            if not isinstance(slug, str) or not publish.SLUG_RE.fullmatch(slug):
                raise HttpError(400, "slug inválido")
            try:
                updated = publish.schedule_post(slug, data.get("scheduled_for"))
            except ValueError as exc:
                raise HttpError(400, str(exc))
            except publish.PostNotFoundError as exc:
                self._send_error_json(404, str(exc))
                return
            payload = {"ok": True}
            payload.update(updated)
            self._send_json(200, payload)
            return
        self._send_error_json(404, "no encontrado")

    def _handle_put(self) -> None:
        path, _query = self._route()
        if not path.startswith("/api/"):
            self._send_error_json(404, "no encontrado")
            return
        if not self._is_authenticated():
            self._send_error_json(401, "no autorizado")
            return
        if path == "/api/research":
            data = self._read_json_body(max_bytes=MAX_RESEARCH_BODY_BYTES)
            try:
                saved = publish.write_research(
                    data.get("slug"), data.get("notes"), data.get("sources")
                )
            except ValueError as exc:
                raise HttpError(400, str(exc))
            self._send_json(200, saved)
            return
        if path == "/api/zettel":
            data = self._read_json_body(max_bytes=MAX_RESEARCH_BODY_BYTES)
            note_id = data.get("id")
            if note_id is not None and (
                isinstance(note_id, bool)
                or not isinstance(note_id, int)
                or note_id <= 0
            ):
                raise HttpError(400, "id de nota inválido")
            try:
                saved = publish.write_zettel(
                    note_id, data.get("title"), data.get("body")
                )
            except publish.ZettelNotFoundError:
                self._send_error_json(404, "nota no encontrada")
                return
            except ValueError as exc:
                raise HttpError(400, str(exc))
            self._send_json(200, saved)
            return
        if path != "/api/post":
            self._send_error_json(404, "no encontrado")
            return

        data = self._read_json_body()
        slug = data.get("slug")
        raw = data.get("raw")
        if not isinstance(slug, str) or not publish.SLUG_RE.fullmatch(slug):
            raise HttpError(400, "slug inválido")
        if not isinstance(raw, str):
            raise HttpError(400, "raw requerido")
        if len(raw.encode("utf-8")) > publish.MAX_RAW_BYTES:
            raise HttpError(413, "raw demasiado grande (máximo 200 KB)")
        _fields, error = publish.validate_raw(raw)
        if error:
            raise HttpError(400, error)
        try:
            publish.write_post(slug, raw)
        except ValueError as exc:
            raise HttpError(400, str(exc))
        self._send_json(200, {"ok": True, "slug": slug})

    def _handle_upload(self, query: dict[str, list[str]]) -> None:
        mime = (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
        if mime not in publish.ALLOWED_UPLOAD_TYPES:
            raise HttpError(415, "tipo de archivo no permitido")
        name = (query.get("name") or [""])[0]
        if not name.strip():
            raise HttpError(400, "name requerido")
        raw_length = self.headers.get("Content-Length")
        try:
            length = int(raw_length) if raw_length is not None else -1
        except ValueError as exc:
            raise HttpError(400, "Content-Length inválido") from exc
        if length < 0:
            raise HttpError(400, "Content-Length inválido")
        if length > MAX_UPLOAD_BYTES:
            raise HttpError(413, "archivo demasiado grande (máximo 5 MB)")
        data = self.rfile.read(min(length, MAX_UPLOAD_BYTES)) if length else b""
        if len(data) < length:
            raise HttpError(400, "cuerpo incompleto")
        if not publish.verify_upload_magic(mime, data):
            raise HttpError(400, "el contenido no coincide con el tipo declarado")
        self._send_json(200, publish.save_upload(name, mime, data))

    def _handle_login(self) -> None:
        if not password_configured():
            self._send_error_json(503, "editor sin configurar: define la contraseña con set-password")
            return
        ip = self._client_ip()
        retry_after = rate_limiter.retry_after(ip)
        if retry_after is not None:
            self._send_error_json(
                429,
                "demasiados intentos fallidos, inténtalo más tarde",
                {"Retry-After": str(retry_after)},
            )
            return
        data = self._read_json_body()
        password = data.get("password")
        if not isinstance(password, str):
            raise HttpError(400, "password requerido")
        if not verify_password(password):
            rate_limiter.record_failure(ip)
            self._send_error_json(401, "contraseña incorrecta")
            return
        rate_limiter.clear(ip)
        expires_ts = int(time.time()) + COOKIE_MAX_AGE
        cookie_value = sign_session(expires_ts)
        cookie = (
            f"{COOKIE_NAME}={cookie_value}; HttpOnly; Secure; SameSite=Lax; "
            f"Path=/; Max-Age={COOKIE_MAX_AGE}"
        )
        self._send_json(200, {"ok": True}, {"Set-Cookie": cookie})

    def _handle_logout(self) -> None:
        self._read_json_body(allow_empty=True)
        cookie = (
            f"{COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0; "
            "Expires=Thu, 01 Jan 1970 00:00:00 GMT"
        )
        self._send_json(200, {"ok": True}, {"Set-Cookie": cookie})


class EditorHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


SCHEDULER_INTERVAL = 15


def scheduler_loop() -> None:
    while True:
        time.sleep(SCHEDULER_INTERVAL)
        try:
            slugs = publish.publish_due_scheduled()
            if slugs:
                sys.stdout.write(f"[editor] publicación programada: {slugs}\n")
                sys.stdout.flush()
                publish.manager.trigger(slugs[0])
        except Exception as exc:  # noqa: BLE001 - el hilo nunca debe morir
            sys.stdout.write(
                f"[editor] error en el programador: {exc.__class__.__name__}\n"
            )
            sys.stdout.flush()


def main() -> int:
    publish.ensure_state()
    ensure_secret()
    # Reconstruye en cuanto arranca el contenedor: una imagen nueva (código o
    # base de datos) no debe quedar tapada por la build anterior de /data/site.
    publish.manager.trigger()
    scheduler = threading.Thread(
        target=scheduler_loop, name="blog-scheduler", daemon=True
    )
    scheduler.start()
    server = EditorHTTPServer((LISTEN_HOST, LISTEN_PORT), Handler)
    sys.stdout.write(f"[editor] API escuchando en http://{LISTEN_HOST}:{LISTEN_PORT}\n")
    sys.stdout.flush()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())