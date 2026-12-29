#!/bin/sh
set -eu

# 0) Asegura /data y publica la build inicial de la imagen si aún no hay sitio live.
mkdir -p /data/posts /data/site /data/editor
chmod 700 /data/editor 2>/dev/null || true

if [ ! -e /data/site/current ]; then
  rm -rf /data/site/build-initial
  cp -a /usr/share/nginx/html /data/site/build-initial
  ln -sfn build-initial /data/site/current
fi

# 1) API del editor en segundo plano (hereda stdout/stderr del contenedor).
python3 -u /srv/editor/server.py &

# 2) nginx en primer plano (reemplaza al CMD por defecto de la imagen).
exec nginx -g 'daemon off;'
