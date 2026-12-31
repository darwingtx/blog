# SPEC-5 — SEO, bilingual ES (default) + EN, structured data, fixes

Repo: `darwingtx/blog` (Astro 7 + TypeScript, static). Work ONLY in this worktree directory. Do NOT commit,
do NOT push, do NOT run docker/compose/scripts/publicar.mjs. Run `npm run build` yourself and the acceptance
checks at the end, and report the real output.

## Context / conventions you must respect

- Site: `https://blog.chewi.dev` (Astro `site` from `SITE_URL` env or the config default). 100% static, no
  islands, no Tailwind, no client framework. Inline CSS is intentional and MUST NOT be minified (Hallmark stamp in
  `src/styles/global.css`); never edit the stamp. `security.csp` in `astro.config.mjs` hashes inline scripts —
  any inline `<script>` you add must be hashed via the existing `src/lib/csp.ts` helper pattern (see
  `Base.astro`, `ThemeToggle.astro`), or be a non-executed `application/ld+json` data block (that is allowed).
- Content: Markdown in `src/content/blog/` (flat; filename `YYYY-MM-DD-slug.md`); editor posts live in
  `/data/posts/<slug>.md` at runtime and are merged by `editor/publish.py`. Frontmatter schema is in
  `src/content.config.ts`.
- The public blog is a pure reverse-chronological archive: no tag pages, no tag links, tags are INTERNAL metadata
  only. Do NOT emit tags in `meta keywords`, `article:tag` or JSON-LD `keywords`/`articleSection`.
- Theme: light is always the default; dark only via the toggle. Do not touch that logic.
- UI language today is Spanish; all visible copy lives in .astro files. Everything Spanish needs an English
  equivalent (see i18n section).
- Darwin writes and reviews all articles. Do NOT write article content and do NOT add fake posts; you may add one
  throwaway EN post under `src/content/blog/` ONLY if you delete it before finishing, or better: create a temporary
  EN file to test the build, then remove it. Final tree must contain only the existing 4 posts.

## 1. Bilingual routing — Spanish is the default, English is secondary

Spanish URLs stay EXACTLY as they are today (no `/es/` prefix, no redirects):
`/`, `/blog/`, `/blog/<slug>/`, `/archivo/`, `/about/`, `/404`, `/rss.xml`, `/robots.txt`.

Add the English subtree under `/en/`:
- `/en/` — English home (intro + list of EN posts, newest first).
- `/en/blog/` — English index (list of EN posts).
- `/en/blog/<slug>/` — English post page.
- `/en/about/` — English about page.
- `/en/rss.xml` — English feed.

Lists are language-pure: `/` and `/blog/` show only `lang: es` posts; `/en/` and `/en/blog/` only `lang: en`
posts. `getPosts()` in `src/lib/posts.ts` must accept the language (e.g. `getPosts(lang: 'es' | 'en')`) and sort
newest first. Spanish `[slug]` route generates only ES posts, English route only EN posts; slugs are unique
within a language.

No automatic redirects by IP, `Accept-Language` or cookies. Language switching is a visible, crawlable `<a>`.

## 2. Content model

`src/content.config.ts`: keep `lang: z.enum(['es','en']).default('es')`. Add:
`translationOf: z.string().regex(slugLike).optional()` — on an EN post, the slug of the Spanish original.
Keep everything else (title, description, date, updated, tags, draft, cover).

## 3. Head / SEO (Base.astro)

Replace the current hand-rolled meta block with a clean implementation driven by props. Requirements:

- `<html lang>` = post/page language (`es` / `en`).
- `<title>`: ES/EN page titles as today (`Título · blog.chewi.dev`); home keeps `${site.name}, Darwin Castaño`
  for ES and an English equivalent for EN (e.g. `Darwin Castaño, blog`).
- **Canonical: each version points to itself.** The EN page never canonicalizes to ES.
- **hreflang, reciprocal and self-referencing**, absolute URLs, emitted on BOTH pages of a pair and IDENTICAL on
  both:
  - pair exists (ES slug S and EN post whose `translationOf: S`):
    `es` → `https://blog.chewi.dev/blog/S/`, `en` → `https://blog.chewi.dev/en/blog/<en-slug>/`,
    `x-default` → the ES URL.
  - no pair: only self hreflang + `x-default` → self URL.
  - non-post pages: `/` ↔ `/en/`, `/blog/` ↔ `/en/blog/`, `/about/` ↔ `/en/about/` are pairs with the same rule
    (`x-default` = ES). `/archivo/` and `/404` get self + x-default only.
  Implement it as a prop on `Base.astro` (e.g. `alternates: {hreflang, href}[]`) computed by a helper in
  `src/lib/seo.ts` from the post list / page context, so URL logic lives in one place.
- `og:locale` = `es_CO` / `en_US`; add `og:locale:alternate` with the other locale when a pair exists.
- `og:type` = `article` on posts, `website` elsewhere.
- **`og:title` and `twitter:title` = bare page title** (post title, no ` · blog.chewi.dev` suffix). `<title>` keeps
  the suffix. Same for `og:description`/`twitter:description` (post description).
- `og:image` / `twitter:image`: for a post = its PNG OG image (see §7) or `/og.png`; `og:image:type="image/png"`,
  width 1200, height 630, `og:image:alt` = post title on posts (site title elsewhere). Non-post pages keep
  `/og.png`.
- Posts add: `article:published_time`, `article:modified_time` (`updated` or `date`, ISO 8601), and
  `<meta name="author" content="Darwin Castaño">`.
- X/Twitter: keep `twitter:card=summary_large_image`. Add a clearly-marked TODO comment for `twitter:site` /
  `twitter:creator` (Darwin's handle is pending; do not invent one and do not emit empty tags).
- `<link rel="alternate" type="application/rss+xml">`: ES pages → `/rss.xml`; EN pages → `/en/rss.xml`.
- Add `<link rel="apple-touch-icon" href="/apple-touch-icon.png">` and `<link rel="manifest" href="/site.webmanifest">`
  (assets already in `public/`, see §7).
- `theme-color` stays single light `#f8f5ef`.

## 4. Structured data (JSON-LD)

Emit `<script type="application/ld+json" set:html={JSON.stringify(data)}></script>` (absolute URLs, one JSON
object per block or `@graph`):
- Home (`/` and `/en/`): `WebSite` — name `blog.chewi.dev`, url, description, `inLanguage` (`es-CO` / `en`).
- Post pages (both languages): `BlogPosting` — `headline` (post title), `description`, `datePublished`,
  `dateModified`, `inLanguage` (`es-CO` for ES, `en` for EN), `image` (absolute OG PNG URL), `url` +
  `mainEntityOfPage`, `wordCount` (from the rendered body, words split on whitespace), `author` and `publisher`
  as `Person` `Darwin Castaño` (`url: https://chewi.dev`, `sameAs: ["https://github.com/darwingtx",
  "https://linkedin.com/in/darwincastao"]`), and `isBasedOn`/`translationOfWork` cross-link when a pair exists
  (optional). Plus a `BreadcrumbList`: Home/Inicio → Blog/Índice → post title (localized labels:
  ES "Inicio" / "Índice", EN "Home" / "Index"; item URLs point to `/`, `/blog/` (or `/en/`, `/en/blog/`)).
- About (`/about/` and `/en/about/`): `ProfilePage` with `mainEntity` `Person` (name, description, `sameAs`).
- No `keywords`, no tags anywhere in JSON-LD.

## 5. Sitemap and RSS

- `@astrojs/sitemap` is already wired. Add a `serialize` function in `astro.config.mjs` that reads the post
  frontmatter from `src/content/blog/*.md` (fs + a small parser is fine at config time) and for each URL emits:
  - `lastmod` for posts: `updated` if present else `date` (ISO). For other pages omit `lastmod`.
  - `links` (hreflang alternates) for posts and for the paired static pages (`/`↔`/en/`, `/blog/`↔`/en/blog/`,
    `/about/`↔`/en/about/`): `[{url, lang:'es'}, {url, lang:'en'}, {url, lang:'x-default'}]`; unpaired pages get
    self + x-default. Must match the HTML hreflang exactly.
- RSS: `/rss.xml` = ES posts only + `<language>es-CO</language>`; `/en/rss.xml` = EN posts only +
  `<language>en-US</language>`. Both add `<atom:link href="<self>" rel="self" type="application/rss+xml" />`
  (declare `xmlns:atom` on the `<rss>` root; `@astrojs/rss` has no direct option — post-process the returned
  Response string if needed). Descriptions in the post language (already from frontmatter).
- `robots.txt` stays as-is (`Sitemap: .../sitemap-index.xml`).

## 6. i18n for UI + new pages

Add `src/lib/i18n.ts` with a typed dictionary `es` / `en` and a `t(lang, key)` helper. Cover at least: skip
link, header nav labels ("Índice"/"Index", "About"), theme toggle aria/title ("Cambiar tema"/"Toggle theme",
"Cambiar a tema claro"/"Switch to light theme", "Cambiar a tema oscuro"/"Switch to dark theme"), section head
"Posts", reading time ("min de lectura"/"min read"), archive heading + lead, footer labels, post prev/next labels,
404 text, language switch link ("Read in English" on ES posts with pair / "Leer en español" on EN posts),
html lang. `formatDate`/`formatShortDate` in `src/lib/posts.ts` must take the lang (`es-CO` / `en-US`).

- `Header.astro`/`Footer.astro`/`PostCard.astro`/`Tags.astro`/`Prose.astro`/`Base.astro`/`ThemeToggle.astro` take
  a `lang` prop (default `es`). Header nav: ES as today (`/blog/`, `/about/`, chewi.dev), EN → `/en/blog/`,
  `/en/about/`, chewi.dev. Add a compact language switch link in the nav: on ES pages a link labelled `EN`
  pointing to `/en/` (or to the EN post when a pair exists — handled by the post page's own switch link is fine;
  the nav link can always go to `/en/`), on EN pages a link labelled `ES` pointing to `/`.
- `PostCard.astro` links: ES post → `/blog/<slug>/`; EN post → `/en/blog/<slug>/`.
- Post page (`/blog/<slug>/` and `/en/blog/<slug>/`, ideally one shared component or two thin routes using a
  shared `PostView.astro`): date + reading time localized, prev/next links stay within the same language, tags
  chips as now (static spans), and when the translation pair exists show a prominent link at the top:
  ES post → "Read in English" → EN URL; EN post → "Leer en español" → ES URL.
- `site.ts`: add English copy: `descriptionEn`, `introEn`. New EN pages:
  - `/en/` home: title `Darwin Castaño, blog`, heading `Darwin Castaño`, intro = `introEn`, posts list.
  - `/en/blog/`: title `Index`, description EN.
  - `/en/about/`: title `About me`, English body (use EXACTLY this copy, Darwin will review it):
    Paragraph 1: "I'm Darwin Castaño, infrastructure engineer and security enthusiast. I work with servers,
    containers, networks and automation, and I like to understand how things work inside before adopting them.
    In my spare time I run a homelab where I test language models on commodity hardware, self-hosted deployments
    and observability tools."
    Paragraph 2: "This blog is my public notebook: I write about what I learn building, breaking and repairing
    systems. You can find me at chewi.dev, on GitHub as @darwingtx, on LinkedIn, or write me at
    dc162005@gmail.com." (same links as ES about page).
  - EN `<title>` suffix stays ` · blog.chewi.dev`.
- Design: reuse the existing classes (no new visual language); EN pages must look identical to ES ones. The EN
  nav/active state is not needed (there is none today).

## 7. Assets already added in this worktree (do not regenerate, just reference them)

- `public/og/agentes.png`, `public/og/cluster.png`, `public/og/homelab.png` — PNG 1200x630 rasterized from
  `public/covers/*.svg`.
- `public/apple-touch-icon.png` (180), `public/icon-192.png`, `public/icon-512.png`, `public/site.webmanifest`.
- `scripts/og-covers.sh` — regenerates `public/og/<name>.png` from `public/covers/<name>.svg` (uses Playwright
  Chrome; `CHROME_PATH` overridable).
- Mapping helper in `src/lib/posts.ts` (or `seo.ts`): `ogImageFor(post)` → if `post.data.cover` matches
  `/covers/<name>.svg` and `public/og/<name>.png` exists on disk → `/og/<name>.png`; else `/og.png`. Use it for
  `og:image`, `twitter:image` and JSON-LD `image`.
- README: document `scripts/og-covers.sh` ("después de crear una portada SVG nueva, corre el script para generar
  su PNG de og:image") and the EN authoring flow (frontmatter `lang: en`, `translationOf: <slug-es>`).

## 8. Editor (admin panel) support for both languages

- `editor/publish.py`: `_post_meta()` must also return `lang` (default `es`) and `translationOf` (string or empty)
  so `GET /api/posts` includes them for both repo and editor posts. `_run_pipeline`'s post-existence check currently
  expects `blog/<slug>/index.html`: it must expect `en/blog/<slug>/index.html` when the post's `lang` is `en`
  (read lang from the post file or from the synced content). Do not change the auth, CSP or data-dir logic.
- `admin/index.html` + `admin/editor.js`: add a **Idioma** `<select id="f-lang">` (`es` / `en`) and a
  **Traducción de** input (`id="f-translationof"`, with a `<datalist>` of existing ES slugs from the loaded post
  list, only meaningful when lang=en; clear it or ignore it when lang=es). When loading a post, populate both from
  its frontmatter; when building the markdown, write `lang: <es|en>` always and `translationOf: <slug>` only when
  non-empty (and lang=en). Show a small `ES`/`EN` badge on the post list rows. Keep the panel UI in Spanish.
- `editor/server.py`: no endpoint changes needed beyond what `publish.py` returns; make sure `PUT /api/post`
  still validates and accepts those fields (they ride inside the raw markdown frontmatter).

## 9. nginx

Add `absolute_redirect off;` to the `server` block in `nginx.conf` (next to `server_tokens off;`) so the 301
for a directory path without trailing slash returns a relative `Location` (stays https behind the Cloudflare
tunnel). Do not change anything else in nginx.

## 10. Quality bar / acceptance checks (run them yourself and report output)

1. `npm run build` succeeds with zero errors; `dist/` contains: `index.html`, `blog/index.html`,
   `blog/<es-slug>/index.html` for each non-draft ES post, `en/index.html`, `en/blog/index.html`,
   `en/blog/<en-slug>/index.html` (only if an EN test post exists), `en/about/index.html`, `en/rss.xml`,
   `rss.xml`, `sitemap-0.xml`, `404.html`, `about/index.html`, `archivo/index.html`.
2. `grep -o 'hreflang="[^"]*"' dist/blog/<slug>/index.html` shows `es` + `x-default` (and `en` when paired);
   with a temporary EN post paired to an ES post, both pages carry the same three alternates, `es`→ES URL,
   `en`→EN URL, `x-default`→ES URL, and each page's `rel=canonical` is its own URL. Delete the temp EN post
   afterwards and confirm the build still passes.
3. No `prefers-color-scheme` anywhere; theme script still `stored === 'dark' ? 'dark' : 'light'`.
4. `og:image` on a post with a cover = `https://blog.chewi.dev/og/<name>.png`; `og:type=article`;
   `og:title` has no ` · ` suffix; `og:locale` matches the page language.
5. JSON-LD present and valid JSON on home, post and about (validate with
   `python3 -c "import json,re,sys; s=open('dist/.../index.html').read(); [json.loads(x) for x in
   re.findall(r'<script type=\"application/ld\+json\">(.*?)</script>', s, re.S)]"`).
6. `dist/sitemap-0.xml` has `<lastmod>` on post URLs and `xhtml:link` hreflang annotations that match the HTML.
7. `dist/rss.xml` has `atom:link rel="self"` + `<language>es-CO</language>`, contains no EN posts;
   `dist/en/rss.xml` equivalent with `en-US`.
8. No `href="/tags/` anywhere; tag chips remain `<span>`; no `keywords` meta; no tags in JSON-LD.
9. `dist/index.html` lists only ES posts; `dist/en/index.html` lists only EN posts.
10. Run the Hallmark static lint and report the result (render tier optional):
    `node /home/chewi/build/hallmark/skills/hallmark/scripts/sloplint.mjs dist`
    (if the script is missing, say so). It must not introduce FAILs.
11. `python3 -m py_compile editor/publish.py editor/server.py` passes; `node --check admin/editor.js` passes.
12. `nginx.conf` syntax: you cannot run nginx here, just make sure the directive is a valid server-level one.

## 11. Docs to update

- `README.md`: bilingual sections (URL scheme, frontmatter fields `lang`/`translationOf`, how to publish an EN
  translation, `/en/` routes), `scripts/og-covers.sh`, JSON-LD/hreflang mention, sitemap `lastmod`, editor fields.
- Do not edit `SPEC.md`…`SPEC-4.md`. `SPEC-5.md` (this file) is already listed in `scripts/publicar.mjs`.

## Out of scope

Cloudflare settings (Darwin does them by hand), deployment, performance work (LCP/edge cache = SPEC-6), new
articles/translations, tag pages, search, pagination, CSS minification, redesign. Do not touch `SECURITY-AUDIT.md`.
