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
cover: "/ruta/opcional.png" # opcional
---

Contenido del post en Markdown.
```

- `draft: true` excluye el post por completo de la build de producción (y de sus rutas, etiquetas y RSS).
- `tags` van en minúsculas y sin espacios (usa guiones): `infraestructura`, `ia`, `llms`, `homelab`, `seguridad`.
- `lang` acepta `"es"` (por defecto) o `"en"`.
- El tiempo de lectura se calcula automáticamente a 200 palabras por minuto.

## Portadas y color

Las portadas son opcionales. Para añadir una:

- Usa una imagen de 1200×630 (16:9) en `public/covers/slug.svg` o `public/covers/slug.png`, por ejemplo `public/covers/cluster.svg`.
- Añade `cover: "/covers/cluster.svg"` al frontmatter del post. Debe empezar por `/` (ruta interna); el esquema rechaza URLs externas.
- Con `cover` la imagen aparece en la tarjeta del índice, arriba del artículo y como `og:image`/`twitter:image` del post (URL absoluta); sin `cover` se usa `/og.png`.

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

## Desplegar

El despliegue sigue el flujo del repositorio: se hace commit y `git push` a GitHub, y el servidor lo detecta, reconstruye la imagen Docker y reemplaza el contenedor.

```bash
git add .
git commit -m "Nuevo post: ..."
git push
```

La imagen se construye con el `Dockerfile` incluido (`node:22-alpine` para compilar y `nginx:1.30-alpine` para servir, ambas fijadas por digest). La etapa de build instala con `npm ci --ignore-scripts` y en la imagen final solo quedan nginx y `dist/`. `nginx.conf` aplica gzip, caché por tipo de archivo, cabeceras de seguridad (CSP con los hashes que genera Astro, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`), `server_tokens off`, la página 404 propia y `try_files`. El dominio canónico se define en `astro.config.mjs` (`https://blog.chewi.dev`) y se puede sobrescribir con la variable `SITE_URL` en la build; el build falla si `SITE_URL` no es un origen `https://` válido.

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

Cualquier fallo detiene el proceso con un error visible. Las especificaciones que guían el proyecto están en `SPEC.md` y `SPEC-2.md`.

## Estructura

```
├── public/                  favicon.svg, og.png y archivos estáticos
├── scripts/nuevo-post.mjs   generador de posts desde la CLI
├── scripts/publicar.mjs     publicar, sincronizar y desplegar en un comando
├── SPEC.md                  especificación inicial del blog
├── SPEC-2.md                especificación de portadas y color
├── src/
│   ├── components/          Header, Footer, PostCard, Prose, ThemeToggle
│   ├── content/blog/        posts en Markdown
│   ├── content.config.ts    esquema y colección de blog
│   ├── data/site.ts         nombre, descripción y enlaces
│   ├── layouts/Base.astro   HTML base, SEO, tema y barra de progreso
│   ├── lib/posts.ts         carga, filtrado y utilidades de posts
│   ├── pages/               rutas: /, /blog/, /blog/[slug]/, /tags/[tag]/,
│   │                        /archivo/, /about/, /404, /rss.xml, /robots.txt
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

## Notas de diseño

- Sin fuentes externas ni peticiones a CDN: solo stack de fuentes del sistema y un script mínimo para el tema y la barra de lectura.
- Tema claro por defecto salvo `prefers-color-scheme: dark`; la elección se guarda en `localStorage['theme']` y se aplica antes del primer pintado.
- Columna de lectura de 720px, accesible, con enlaces de foco visibles, enlace para saltar al contenido y soporte de `prefers-reduced-motion`.
