#!/usr/bin/env bash
# Rasteriza cada portada SVG de public/covers a PNG 1200x630 en public/og/
# (las redes sociales no aceptan SVG como og:image). Uso: scripts/og-covers.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

CHROME="${CHROME_PATH:-}"
if [ -z "$CHROME" ]; then
  for candidate in \
    "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome \
    "$HOME"/.cache/puppeteer/chrome/linux-*/chrome-linux64/chrome; do
    if [ -x "$candidate" ]; then CHROME="$candidate"; break; fi
  done
fi
if [ -z "$CHROME" ] || [ ! -x "$CHROME" ]; then
  echo "No se encontró Chrome: define CHROME_PATH o instala el navegador de Playwright/Puppeteer." >&2
  exit 1
fi

mkdir -p public/og
for svg in public/covers/*.svg; do
  [ -e "$svg" ] || continue
  name="$(basename "$svg" .svg)"
  "$CHROME" --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
    --force-device-scale-factor=1 --window-size=1200,630 \
    --screenshot="public/og/$name.png" "file://$ROOT/$svg" >/dev/null 2>&1
  echo "public/og/$name.png"
done
