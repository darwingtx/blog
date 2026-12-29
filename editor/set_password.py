#!/usr/bin/env python3
"""Configura la contraseña del editor escribiendo /data/editor/password.hash."""

from __future__ import annotations

import getpass
import hashlib
import os
import secrets
import sys
import tempfile

DATA_DIR = os.environ.get("BLOG_DATA_DIR", "/data")
EDITOR_DIR = os.path.join(DATA_DIR, "editor")
HASH_PATH = os.path.join(EDITOR_DIR, "password.hash")
SECRET_PATH = os.path.join(EDITOR_DIR, "secret.key")

SCRYPT_N = 2**14
SCRYPT_R = 8
SCRYPT_P = 1
HASH_BYTES = 32
SALT_BYTES = 16


def _ensure_editor_dir() -> None:
    os.makedirs(EDITOR_DIR, mode=0o700, exist_ok=True)
    try:
        os.chmod(EDITOR_DIR, 0o700)
    except OSError:
        pass


def _ensure_secret() -> None:
    if os.path.exists(SECRET_PATH):
        try:
            os.chmod(SECRET_PATH, 0o600)
        except OSError:
            pass
        return
    secret = secrets.token_hex(32)
    fd, tmp = tempfile.mkstemp(prefix=".secret.", dir=EDITOR_DIR)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(secret + "\n")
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


def _read_password() -> str:
    if sys.stdin.isatty():
        first = getpass.getpass("Contraseña: ")
        second = getpass.getpass("Repite la contraseña: ")
        if first != second:
            print("Las contraseñas no coinciden.", file=sys.stderr)
            sys.exit(1)
        return first
    line = sys.stdin.readline()
    return line.rstrip("\r\n")


def main() -> int:
    _ensure_editor_dir()
    _ensure_secret()
    password = _read_password()
    if not password:
        print("La contraseña no puede estar vacía.", file=sys.stderr)
        return 1

    salt = os.urandom(SALT_BYTES)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=HASH_BYTES,
    )
    content = f"scrypt${salt.hex()}${derived.hex()}\n"

    fd, tmp = tempfile.mkstemp(prefix=".password.", dir=EDITOR_DIR)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(content)
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp, 0o600)
        os.replace(tmp, HASH_PATH)
        # El contenedor corre como root, así que password.hash queda root:root 600 (lo lee
        # la API, también root). Se conserva por claridad: el archivo es solo del editor.
        try:
            os.chmod(HASH_PATH, 0o600)
        except OSError:
            pass
    finally:
        if os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except OSError:
                pass

    print("Contraseña del editor guardada en /data/editor/password.hash")
    return 0


if __name__ == "__main__":
    sys.exit(main())
