# syntax=docker/dockerfile:1
# 1) Build: genera el sitio estático en /app/dist
# Imágenes fijadas por digest; actualizarlas con Dependabot/Renovate.
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
WORKDIR /app
# Dominio canónico (canonical, og:url, sitemap). Sin valor usa el default de astro.config.mjs.
ARG SITE_URL
ENV SITE_URL=$SITE_URL
COPY package.json package-lock.json ./
# Solo fsevents (opcional, macOS) tiene scripts de instalación en este lockfile.
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

# 2) Runtime: nginx + python3 (API del editor) + node (rebuilds en caliente).
# Rama estable 1.30; la 1.27 no recibe parches de seguridad desde junio de 2025.
FROM nginx:1.30-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce
RUN apk add --no-cache python3 libstdc++

# Node 22 autónomo (binario musl) para reconstruir Astro desde el editor.
COPY --from=build /usr/local/bin/node /usr/bin/node

# Fuentes y node_modules para `astro build` en runtime (sin npm install).
COPY --from=build /app/package.json /app/astro.config.mjs /app/tsconfig.json /app/
COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/src /app/src
COPY --from=build /app/public /app/public
# Copia limpia de los posts del repo para que cada publish parta de los originales.
COPY --from=build /app/src/content/blog /srv/repo-blog

# Sitio inicial servido por nginx como fallback/default.
COPY --from=build /app/dist /usr/share/nginx/html

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
COPY editor /srv/editor
COPY admin /usr/share/nginx/admin

EXPOSE 80
ENTRYPOINT ["/entrypoint.sh"]
