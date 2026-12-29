# blog.chewi.dev

Blog personal de Darwin Castaño (`chewi`). Es un subdominio independiente de [chewi.dev](https://chewi.dev), con estética propia, minimalista y centrada en la lectura. Está construido con Astro 7 y TypeScript, se genera como sitio estático y comparte la paleta de colores del sitio principal (papel, tinta, rojo, amarillo, cian y rosa), con tema claro por defecto y tema oscuro.

## Escribir un post

Los posts son archivos Markdown en `src/content/blog/` con el nombre `YYYY-MM-DD-slug.md`. La URL pública se deriva del nombre quitando la fecha: `/blog/<slug>/`.

La forma rápida de empezar es usar el generador:

```bash
node scripts/nuevo-post.mjs "Mi título"
# o
npm run nuevo-post -- "Mi título"
```

El script crea `src/content/blog/YYYY-MM-DD-mi-titulo.md` con el frontmatter base y la fecha de hoy, sin sobrescribir archivos existentes. Luego edita el archivo:

```yaml
---
title: "Mi título"
description: "Resumen de hasta 200 caracteres."
date: 2026-12-29
tags: ["infraestructura", "ia"]
draft: false
lang: "es"
translationOf: "slug-del-original-en-espanol" # solo en posts en inglés
cover: "/ruta/opcional.png" # opcional
---

Contenido del post en Markdown.
```

- `draft: true` excluye el post por completo de la build de producción (y de sus rutas, etiquetas y RSS).
- `tags` van en minúsculas y sin espacios (usa guiones): `infraestructura`, `ia`, `llms`, `homelab`, `seguridad`.
- `lang` acepta `"es"` (por defecto) o `"en"`.
- `translationOf` solo se usa en posts en inglés: es el slug del post original en español. El slug es único dentro de cada idioma.
- El tiempo de lectura se calcula automáticamente a 200 palabras por minuto.

## Bilingüe: español (por defecto) e inglés

El español es el idioma por defecto y no lleva prefijo. El inglés vive bajo `/en/`. No hay redirecciones automáticas por IP, `Accept-Language` ni cookies: el cambio de idioma es un enlace visible y rastreable en la cabecera (y, en posts traducidos, un enlace destacado arriba del artículo).

| Español | Inglés |
| --- | --- |
| `/` | `/en/` |
| `/blog/` | `/en/blog/` |
| `/blog/<slug>/` | `/en/blog/<slug>/` |
| `/about/` | `/en/about/` |
| `/rss.xml` | `/en/rss.xml` |
| `/archivo/`, `/404` | — (solo español) |

Las listas son puras por idioma: `/` y `/blog/` solo muestran posts `lang: "es"`; `/en/` y `/en/blog/` solo posts `lang: "en"`. Los posts en inglés se escriben en `src/content/blog/YYYY-MM-DD-<slug>.md` con `lang: "en"` y `translationOf: "<slug-es>"` cuando son traducción de un post en español. Al existir el par, ambas páginas emiten `hreflang` recíprocos (`es`, `en`, `x-default` → español), cada una con su `rel=canonical` propio y enlaces cruzados para leer en el otro idioma.

Cada post también genera SEO y datos estructurados: Open Graph/Twitter con `og:image` PNG, `BlogPosting` + `BreadcrumbList` en JSON-LD, y entradas en el sitemap con `lastmod` (`updated` si existe, si no `date`) y anotaciones `xhtml:link` de `hreflang` que coinciden con el HTML. Los posts con portada SVG usan su PNG de `public/og/` como imagen social.

## Portadas y color

Las portadas son opcionales. Para añadir una:

- Usa una imagen de 1200×630 (16:9) en `public/covers/slug.svg` o `public/covers/slug.png`, por ejemplo `public/covers/cluster.svg`.
- Añade `cover: "/covers/cluster.svg"` al frontmatter del post. Debe empezar por `/` (ruta interna); el esquema rechaza URLs externas.
- Con `cover` la imagen aparece en la tarjeta del índice, arriba del artículo y como `og:image`/`twitter:image` del post (URL absoluta); sin `cover` se usa `/og.png`.
- Si la portada es `public/covers/<name>.svg`, el `og:image` usa `public/og/<name>.png` si existe; si no, `/og.png`. `scripts/og-covers.sh`: después de crear una portada SVG nueva, corre el script para generar su PNG de og:image (usa Playwright Chrome; `CHROME_PATH` es sobreescribible).

Todos los colores viven en `src/styles/tokens.css` (nada de colores literales fuera de ese archivo). Tokens principales disponibles:

- Superficies y tinta: `--color-paper`, `--color-paper-2`, `--color-paper-3`, `--color-card`, `--color-ink`, `--color-ink-2`, `--color-muted`, `--color-rule`.
- Acento y estados: `--color-accent` (rojo), `--color-accent-soft` (tinte suave), `--color-accent-ink`, `--color-focus`, `--color-highlight` (amarillo, también en `::selection`).
- Hues extra de la paleta: `--color-cyan` (`#00d1ea`), `--color-pink` (`#ff2e88`), `--color-highlight` (`#ffe14d`). En tema oscuro los tintes de etiquetas usan `color-mix` de baja opacidad para mantener la lectura.

Mapa de color de etiquetas (fondo tintado + borde de la misma gama, texto en tinta):

| Etiqueta | Color |
| --- | --- |
| `ia` | tinte cian |
| `llms` | tinte rojo |
| `infraestructura` | tinte amarillo |
| `homelab` | tinte rosa |
| `seguridad` | tinte tinta |
| cualquier otra | neutro (`--color-paper-2` / `--color-rule`) |

El mapa se define con atributos `data-tag` en `Tags.astro`/`global.css`; una etiqueta nueva desconocida cae al neutro sin tocar código.

Las etiquetas son **solo metadatos internos** (frontmatter, categorías del RSS, editor): no hay páginas de tags ni chips clicables en producción. El sitio público es estrictamente cronológico, del post más reciente al más antiguo. Para consultas por tag, usa los `.md` del repo o la API del editor (`GET /api/posts`).

## Imágenes y portada

Las imágenes de los posts se suben desde el editor privado (`/admin/`, ver SPEC-7):

- **Subir una portada**: en el campo **Portada** del formulario, pulsa **Subir portada** (PNG/JPG/WebP) o escribe una ruta `/uploads/...` o `/covers/...`. El campo se guarda como `cover` en el frontmatter y alimenta la tarjeta, la cabecera del artículo y `og:image`. Se recomienda PNG/JPG de **1200×630** (16:9).
- **Insertar una imagen en el cuerpo**: pulsa **Insertar imagen** bajo el contenido, elige un archivo (o escribe una URL `/uploads/...`), añade el texto alternativo y, si quieres, un pie de texto. El editor inserta el Markdown en el cursor.
- **Dónde viven**: los archivos se guardan en `/data/uploads/` (fuera de git, dentro del volumen `./data:/data` del stack) y nginx los sirve directamente y sin autenticación en `/uploads/<archivo>`. No se sirven desde `public/`, así que no hace falta reconstruir la imagen para publicarlos.
- **Límites**: tipos permitidos PNG, JPEG, WebP, GIF y SVG; tamaño máximo **5 MB** por archivo. El servidor comprueba el `Content-Type`, los magic bytes y el tamaño antes de escribir el archivo de forma atómica con un nombre único.
- **Pie de imagen**: en Markdown, `![alt](/uploads/x.png "pie de texto")` se renderiza como `<figure class="prose-figure"><img … loading="lazy" decoding="async"><figcaption>pie de texto</figcaption></figure>`. Las imágenes sin título (o dentro de un enlace) se renderizan como `<img>` normal con `loading="lazy"` y `decoding="async"`.
- **og:image**: `ogImageFor` en `src/lib/posts.ts` devuelve `{ url, type }`. Sin portada usa `/og.png` (`image/png`); una portada `/covers/<name>.svg` usa `/og/<name>.png` si existe; una portada `/uploads/<file>.jpg|.jpeg|.png|.webp` se usa tal cual con su MIME (`image/jpeg`, `image/png`, `image/webp`); las portadas SVG (de `/uploads/` o cualquier otra) **nunca** se usan como `og:image` y caen a `/og.png` porque las redes sociales rechazan SVG. Otras rutas internas existentes en `public/` se usan con `image/png` por defecto.
- **Aviso SVG**: subir SVG está permitido para imágenes del cuerpo, pero un SVG nunca será el `og:image` del post. Para la portada usa PNG/JPG/WebP (o un SVG en `/covers/` con su PNG homólogo en `public/og/`).

## Probar en local

Requiere Node 22 o superior.

```bash
npm install
npm run dev
```

El servidor de desarrollo queda disponible en `http://localhost:4321`. Para comprobar la build de producción:

```bash
npm run build
npm run preview
```

La build genera `dist/` con las páginas estáticas, el RSS, `robots.txt` y el sitemap.

## Editor privado en `/admin`

El sitio publicado sigue siendo 100 % estático (Astro + nginx), pero el contenedor incluye un editor privado con contraseña en **https://blog.chewi.dev/admin** para escribir y publicar sin reconstruir ni reiniciar el contenedor.

- **Configurar la contraseña** (una vez, en el host, con el contenedor `blog-web` levantado):

  ```bash
  cd /opt/homelab/stacks/blog
  ./set-password.sh
  # equivale a: docker exec -it blog-web python3 /srv/editor/set_password.py
  ```

  Pide la contraseña sin eco y escribe `/data/editor/password.hash` (`scrypt` n=2^14, r=8, p=1, sal aleatoria de 16 bytes). Si aún no existe, `/api/login` responde 503 indicando cómo definirla. La cookie de sesión `blog_sid` es HttpOnly/Secure/SameSite=Lax (30 días) y se firma con HMAC-SHA256 usando `/data/editor/secret.key`. Los secretos viven solo en `data/` en el host, nunca en git.

- **Escribir y publicar**: entra en `/admin/`, pulsa **Nuevo post** (o elige un post del repo, que aparece con el chip **del repo**; al guardarlo se crea una copia en `/data/posts/<slug>.md` que sombrea al original). Rellena título, slug, fecha, **Idioma** (`es`/`en`), **Traducción de** (slug del original en español, solo para `en`; sugiere los slugs ES existentes), descripción, etiquetas, borrador y Markdown. La lista muestra un badge `ES`/`EN`. Al guardar se escribe `lang` siempre y `translationOf` solo cuando está presente y el idioma es `en`; la build comprueba `en/blog/<slug>/index.html` para posts en inglés. **Guardar** (Ctrl/Cmd+S) hace `PUT /api/post` y lanza la build en segundo plano; **Publicar** hace `POST /api/publish`; **Eliminar** borra la copia del editor (nunca los originales del repo). La barra inferior muestra `Estado:` y `Último despliegue:` y se refresca cada 2 s hasta que la build termina.

- **Publicación en caliente**: la API (`app-src/editor/server.py`, Python 3 stdlib, solo escucha en `127.0.0.1:8096`) encola la build en un hilo que sincroniza `/data/posts/*.md` sobre `/app/src/content/blog/` (partiendo de la copia limpia del repo en `/srv/repo-blog/`), ejecuta `node node_modules/astro/bin/astro.mjs build --outDir /app/dist.tmp` sin `npm install`, copia el resultado a `/data/site/build-<ts>/`, verifica las rutas clave y cambia el symlink `/data/site/current` de forma atómica. nginx usa `root /data/site/current;`, así que la build nueva se sirve al instante sin reiniciar el contenedor. Si la build falla (`state.json` → `error`), la build anterior sigue live. Los borradores se listan en el editor pero Astro los excluye del sitio público.

- **Rollback**: las builds anteriores quedan en `/data/site/build-<ts>/`; basta `ln -sfn build-<ts-anterior> /data/site/current` (en el host sobre `data/site/current` o con `docker exec blog-web ...`). El volumen `./data:/data` del stack conserva todo aunque se reconstruya la imagen.

- **Seguridad**: slug validado (`^[a-z0-9]+(?:-[a-z0-9]+)*$`) y comprobación de contención con `realpath`, cuerpos JSON ≤ 300 KB y `Content-Type: application/json` obligatorio (415 si no), rate limit de 5 intentos fallidos de login por IP y 15 minutos (429 con `Retry-After`), `subprocess.run` con lista de argumentos y `shell=False`, sin `eval`/`exec`. nginx añade `X-Robots-Tag: noindex, nofollow` y `Cache-Control: no-store` en `/api`, y una CSP estricta para `/admin` (JS/CSS externos, sin inline); las páginas públicas mantienen su estructura y su CSP de Astro.

- **Archivos del editor**: `editor/server.py`, `editor/publish.py`, `editor/set_password.py` (imagen: `/srv/editor/`) y `admin/index.html`, `admin/editor.css`, `admin/editor.js` (imagen: `/usr/share/nginx/admin/`). `entrypoint.sh` prepara `/data`, arranca la API en segundo plano y ejecuta nginx en primer plano.

## Desplegar

El despliegue de cambios de código sigue el flujo del repositorio: se hace commit y `git push` a GitHub, y el servidor lo detecta, reconstruye la imagen Docker y reemplaza el contenedor. Los posts escritos en `/admin` ya **no necesitan** este flujo: se guardan en `/data/posts/` y se publican en caliente.

```bash
git add .
git commit -m "Nuevo post: ..."
git push
```

La imagen se construye con el `Dockerfile` incluido (`node:22-alpine` para compilar y `nginx:1.30-alpine` como runtime, ambas fijadas por digest). La etapa de build instala con `npm ci --ignore-scripts`; en la imagen final quedan nginx, python3, node (copiado del build), `/app` (fuentes + `node_modules`), `/srv/repo-blog`, `/srv/editor`, `/usr/share/nginx/admin` y `dist/` inicial en `/usr/share/nginx/html`. `nginx.conf` aplica gzip, caché por tipo de archivo, cabeceras de seguridad (CSP con los hashes que genera Astro en las páginas públicas, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`), `server_tokens off`, la página 404 propia y `try_files`, además de `/admin/` y el proxy `/api/` → `127.0.0.1:8096`. El dominio canónico se define en `astro.config.mjs` (`https://blog.chewi.dev`) y se puede sobrescribir con la variable `SITE_URL` en la build; el build falla si `SITE_URL` no es un origen `https://` válido.

## Publicar en un solo comando

```bash
npm run publicar -- "mi-post"
# sin argumento usa el mensaje "post: actualización del blog"
npm run publicar
```

El script `scripts/publicar.mjs` hace todo el flujo:

1. Comprueba que el directorio es un repo git, está en la rama `main`, no hay conflictos ni operaciones a medias y hay cambios que publicar.
2. Ejecuta `npm run build`.
3. Hace `git add -A`, commit con mensaje `post: <mensaje>` (o `post: actualización del blog` si no pasas argumento) y `git push origin main`.
4. Sincroniza `src/` y `public/` con `rsync` y copia `astro.config.mjs`, `Dockerfile`, `nginx.conf`, `package.json`, `package-lock.json`, `tsconfig.json`, `.dockerignore`, `README.md`, `SPEC.md` y `SPEC-2.md` a `/opt/homelab/stacks/blog/app-src/`.
5. Sube la etiqueta `blog-web:1.0.N` en `/opt/homelab/stacks/blog/compose.yml` y ejecuta `docker compose build` y `docker compose up -d` en `/opt/homelab/stacks/blog`.
6. Hace `curl` a `http://127.0.0.1:8085/` e imprime el estado HTTP.

Cualquier fallo detiene el proceso con un error visible. `publicar.mjs` solo sincroniza `src/` y `public/` y los archivos de configuración a `app-src/`; el volumen `data/` del stack (posts del editor, contraseña, builds y estado) queda fuera y no se toca. Las especificaciones que guían el proyecto están en `SPEC.md`, `SPEC-2.md`, `SPEC-3.md`, `SPEC-4.md`, `SPEC-5.md` y `SPEC-7.md`.

## Estructura

```
├── public/                  favicon.svg, og.png, iconos, manifest, og/ y covers/
├── scripts/nuevo-post.mjs   generador de posts desde la CLI
├── scripts/og-covers.sh     rasteriza portadas SVG a PNG 1200x630 en public/og/
├── scripts/publicar.mjs     publicar, sincronizar y desplegar en un comando
├── editor/                  API del editor privado (Python 3 stdlib)
│   ├── server.py            HTTP 127.0.0.1:8096, auth, rate limit, rutas /api/*
│   ├── publish.py           sincronización de posts, build Astro y swap atómico
│   └── set_password.py      genera /data/editor/password.hash (scrypt)
├── admin/                   UI del editor (/usr/share/nginx/admin/)
├── entrypoint.sh            arranque: /data, API en background, nginx
├── SPEC.md                  especificación inicial del blog
├── SPEC-2.md                especificación de portadas y color
├── SPEC-3.md                especificación del editor privado
├── SPEC-4.md                especificación de archivo y tema
├── SPEC-5.md                especificación de SEO, bilingüe y datos estructurados
├── SPEC-7.md                especificación de imágenes, portada y pie de texto
├── src/
│   ├── components/          Header, Footer, PostCard, PostView, Prose, Tags, ThemeToggle
│   ├── content/blog/        posts en Markdown
│   ├── content.config.ts    esquema y colección de blog
│   ├── data/site.ts         nombre, descripciones, intros y enlaces
│   ├── layouts/Base.astro   HTML base, SEO, JSON-LD, tema y barra de progreso
│   ├── lib/i18n.ts          diccionario tipado es/en y helper t(lang, key)
│   ├── lib/posts.ts         carga, filtrado por idioma, fechas y og:image
│   ├── lib/seo.ts           canonical, hreflang, URLs y JSON-LD
│   ├── pages/               ES: /, /blog/, /blog/[slug]/, /archivo/, /about/, /404,
│   │                        /rss.xml, /robots.txt; EN: /en/, /en/blog/,
│   │                        /en/blog/[slug]/, /en/about/, /en/rss.xml
│   └── styles/global.css    estilos globales y tokens de color
├── astro.config.mjs
├── Dockerfile
├── nginx.conf
└── package.json
```

## Comandos

| Comando | Qué hace |
| --- | --- |
| `npm run dev` | Inicia el servidor de desarrollo |
| `npm run build` | Genera el sitio estático en `dist/` |
| `npm run preview` | Sirve la build de producción en local |
| `npm run nuevo-post -- "Título"` | Crea un post nuevo con frontmatter base |
| `npm run publicar -- "mensaje"` | Construye, commitea, pushea, sincroniza y despliega el blog |
| `/admin` (navegador) | Editor privado: escribir, guardar y publicar posts en caliente |

## Notas de diseño

- Sin fuentes externas ni peticiones a CDN: solo stack de fuentes del sistema y un script mínimo para el tema y la barra de lectura.
- Tema claro por defecto siempre (no se consulta `prefers-color-scheme`); solo cambia a oscuro si la persona lo activa con el botón. La elección se guarda en `localStorage['theme']` y se aplica antes del primer pintado.
- Columna de lectura de 720px, accesible, con enlaces de foco visibles, enlace para saltar al contenido y soporte de `prefers-reduced-motion`.