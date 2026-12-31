# SPEC — blog.chewi.dev

A personal blog for Darwin Castaño (chewi), hosted at `https://blog.chewi.dev`. Static site, Astro, minimal Notion-like reading surface. It borrows the *palette* of the main site (chewi.dev) but stays calm and typographic.

## Goal (non-negotiable)

1. A separate subdomain site: `https://blog.chewi.dev` (NOT a path on chewi.dev).
2. Visual identity: minimalist, centred reading column, Notion-ish. Uses the colour tokens of chewi.dev (paper #f8f5ef, ink #111111, muted #45413c, line #ddd6ca, card #ffffff, red #d0101a, yellow #ffe14d, cyan #00d1ea, pink #ff2e88) on LIGHT as the default, plus a dark theme with the exact values from chewi.dev: paper #0e0e13, ink #f3efe6, muted #c4beb4, line #2c2a33, card #17171e, red #ff4757. No Spider-Verse effects (no halftone, no comic panels, no Bangers font, no misprint shadows). Max 2 font families, system-first stack (no external font requests): a serif/sans pair or one sans + one mono for code.
3. Writing workflow: posts are Markdown files in `src/content/blog/*.md` authored from an editor in a git repo, committed, pushing to GitHub, then redeployed. A `scripts/nuevo-post.mjs` helper scaffolds a new post file from the CLI so writing is one command.
4. Astro 7 + TypeScript, static output.

## Stack and versions

- Astro 7 (`astro@^7.4.5`), `@astrojs/sitemap`, `sharp` only if needed for image handling (skip if not needed).
- No Tailwind, no React/Vue/Svelte islands, no client-side JS beyond a tiny theme toggle script and a reading-progress bar. Keep the JS budget under ~2 KB.
- Node 22.

## Design system

- Reading column: max-width 720px (`--measure`), centred, generous padding (`clamp(1.25rem, 5vw, 2.5rem)` on the sides).
- Type scale: body 1.125rem / line-height 1.7; h1 clamp(2rem, 5vw, 2.75rem), letter-spacing -0.02em; h2 1.5rem; h3 1.25rem; small/meta 0.875rem.
- Links: ink colour with underline offset 4px; hover/active uses the red accent (#d0101a light, #ff4757 dark) with a 1px underline. Selection background yellow with coal text (same as chewi.dev).
- Code blocks: monospace, card background, 1px line border, no rainbow syntax chrome (either plain or a very restrained token colouring: keyword red, string muted, comment muted at 60% opacity).
- Lists, blockquotes (left 2px line border + padding), hr (1px line), images with rounded 8px + caption option.
- Header: sticky, thin, blurred; site title "blog.chewi.dev" (or "Chewi — blog") left, nav right: Índice / About / theme toggle, plus a link back to chewi.dev ("← chewi.dev").
- Footer: minimal, one line, © year Darwin Castaño · RSS link · GitHub.
- Theme: light default unless `prefers-color-scheme: dark`, persisted in `localStorage['theme']`, applied before first paint (inline script in head, copy the pattern from chewi.dev). Toggle button with aria-label, no view-transition animation.
- Motion: only a subtle fade for the page, respect `prefers-reduced-motion`.

## Content model

`src/content.config.ts` (Astro 7 uses `src/content.config.ts` with `defineCollection` + `glob` loader):

```ts
blog collection, glob loader on ./src/content/blog
schema: title (string, required), description (string, required, <= 200 chars),
        date (date, required), updated (date, optional), tags (array of string, default []),
        draft (boolean, default false), lang ("es" | "en", default "es"),
        cover (string, optional), readingTime (optional computed).
```

- File name convention: `src/content/blog/YYYY-MM-DD-slug.md`; the URL is `/blog/<slug>/` derived from the id without the date prefix (strip `^\d{4}-\d{2}-\d{2}-`).
- `draft: true` posts are excluded from the build in production (`import.meta.env.PROD`).
- Reading time computed from `remark` or a small word-count utility (200 wpm) — no extra dependency if simple.

## Routes

- `/` — home: short intro (1-2 lines: "Escribo sobre infraestructura, IA, LLMs en hardware común, ciberseguridad y lo que aprendo por el camino"), the 3 most recent post entries, then a link "ver todos los posts →" (or the full list if < 10 posts). Actually: show the full list ordered by date desc, with a "Todos" anchor is unnecessary — one simple list.
- `/blog/[slug]/` — post page: title, date (formatted es-CO "29 de diciembre de 2026"), reading time, tags, optional cover, rendered Markdown body, prev/next links at the bottom, back-to-index link.
- `/blog/` — all posts (same list, no intro, can include tag filter links `?tag=`? No: keep it simple, tag archive at `/tags/[tag]/`).
- `/tags/<tag>/` — posts with that tag.
- `/archivo/` (or `/blog/`) — a simple chronological archive by year, grouped by year with `ul`. Use `/archivo/`.
- `/about/` — short about page: who Darwin is (2 paragraphs, ES), links to chewi.dev, GitHub @darwingtx, LinkedIn linkedin.com/in/darwincastao, contact at dc162005@gmail.com.
- `/rss.xml` — RSS 2.0 with all posts (use @astrojs/rss or hand-rolled; @astrojs/rss is acceptable).
- `/robots.txt` — allow all, sitemap URL `https://blog.chewi.dev/sitemap-index.xml`.
- `/404.astro` — minimal 404.
- `sitemap` via `@astrojs/sitemap` with `site: 'https://blog.chewi.dev'`.

## Post content requirements

- At least 3 demo posts in SPANISH, real reading quality, ~500-900 words each, in `src/content/blog/`, with dates around December 2026 and one `draft: true` example (must not appear in the built HTML list but its page... careful: drafts excluded entirely).
  1. `2026-12-20-llama-cpp-cluster-bajo-costo.md` — about his fork of llama.cpp + prima.cpp for serving LLMs on low-cost clusters.
  2. `2026-12-22-homelab-deployment-astro.md` — about self-hosting: Docker, Cloudflare Tunnel, how he serves chewi.dev from his homelab.
  3. `2026-12-26-agentes-de-ia-en-produccion.md` — about putting AI agents in production, what breaks.
  4. `2026-12-18-borrador.md` with `draft: true` (excluded).
- Tags in Spanish lowercase, no spaces (use hyphens): "infraestructura", "ia", "llms", "homelab", "seguridad".
- The site UI copy in Spanish (es-CO), with `<html lang="es">`.

## Writing workflow helper

- `scripts/nuevo-post.mjs`: `node scripts/nuevo-post.mjs "Mi título"` creates `src/content/blog/YYYY-MM-DD-mi-titulo.md` with frontmatter skeleton + today's date; refuses to overwrite existing file; prints the path. No dependencies beyond node stdlib.
- `README.md` (in Spanish) documenting: how to write a post, how to test (`npm run dev`), how to deploy (git push → redeploy), structure, commands, and the fact that it is a subdomain of chewi.dev with its own aesthetic.

## SEO / meta

- `<title>` per page: `{title} · blog.chewi.dev`; home `blog.chewi.dev — Darwin Castaño`.
- description per page, canonical built from `Astro.site` (`https://blog.chewi.dev`), og:title/description/type/url, og:image `https://blog.chewi.dev/og.png` (create a simple og.png? Use an SVG/PNG 1200x630 generated with a script or a simple static file — if you can't generate a PNG, use an .svg and set og:image to `https://blog.chewi.dev/og.svg`, but PNG preferred: generate a minimal PNG with sharp or just ship a 1200x630 PNG created by a small node script using no deps — if hard, skip og:image and keep the rest).
- `twitter:card summary_large_image`, `theme-color` #f8f5ef (and media query for dark).
- `hreflang` not needed (single language ES); posts could be English individually — if `lang: en`, set `<html lang>` per post.

## Accessibility & quality bar

- Semantic landmarks: header/nav/main/article/footer, one h1 per page, visible focus rings (outline 2px red, offset 3px), skip link, colour contrast AA for body text (ink on paper ≥ 7:1, muted on paper ≥ 4.5:1 — verify values).
- No horizontal overflow at 360px.
- Lighthouse-ish: total HTML+CSS per page under ~60 KB, CSS inline (single stylesheet), no render-blocking external resources, images lazy + width/height set.
- `prefers-reduced-motion` respected.
- No `dangerouslySetInnerHTML`-style patterns (Astro's `set:html` allowed only for the theme script in head with its own contents).

## Deployment (context for you, do not deploy yourself)

- The Docker image is built by the repo's own `Dockerfile` (multi-stage node:22-alpine → nginx:1.27-alpine) and `nginx.conf` (gzip, cache rules, `try_files $uri $uri/ =404`) — copy them from the sibling repo at `/home/chewi/build/portfolio/Dockerfile` and `nginx.conf` as the starting point, adapting the build context so `npm ci && npm run build` produce `dist/`.
- `astro.config.mjs` must set `site: 'https://blog.chewi.dev'` (allow `process.env.SITE_URL` override like the portfolio does), and no `server.allowedHosts` hack.
- `.dockerignore` should exclude node_modules, dist, .git, .astro.

## Files to deliver

```
├── SPEC.md (this file, keep)
├── README.md
├── astro.config.mjs
├── tsconfig.json
├── package.json + package-lock.json (run npm install)
├── Dockerfile
├── nginx.conf
├── .dockerignore
├── .gitignore
├── src/
│   ├── content.config.ts
│   ├── content/blog/*.md (4 posts, 1 draft)
│   ├── layouts/Base.astro
│   ├── components/{Header,Footer,PostCard,Prose,ThemeToggle}.astro
│   ├── pages/{index,about,archivo,404}.astro, rss.xml.ts, robots.txt.ts, blog/[slug].astro, blog/index.astro, tags/[tag].astro
│   ├── styles/global.css
│   └── data/site.ts (name, description, links)
├── public/ (favicon.svg, og image if possible)
└── scripts/nuevo-post.mjs
```

## Acceptance checklist

- [ ] `npm install` then `npm run build` succeeds with zero warnings/errors; `dist/` has index.html, blog/<slug>/index.html for each non-draft post, tag pages, archivo, about, rss.xml, sitemap-index.xml, robots.txt.
- [ ] Draft post absent from `dist/`.
- [ ] No external network requests in the built HTML (system fonts, no Google Fonts, no CDN scripts).
- [ ] `grep -o 'blog.chewi.dev' dist/index.html` present (canonical/og).
- [ ] Theme toggle script present in head, `<html data-theme>` set.
- [ ] Mobile 360px: column padding ok, no horizontal scroll.
- [ ] README in Spanish explains workflow.
- [ ] Code comments in Spanish where they exist at all.
