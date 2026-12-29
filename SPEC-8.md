# SPEC-8 — Editor: tema claro fijo y vista previa en vivo del post

Repo: `darwingtx/blog`. Work ONLY in this worktree. Do NOT commit, push, run docker/compose or publicar.mjs.
Run the checks at the end and report the real output.

## Context

- Private editor: `admin/index.html` + `admin/editor.css` + `admin/editor.js` (vanilla JS, no deps, strict CSP for
  `/admin/`: `default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' ...` —
  NO inline `<style>`, NO inline `<script>`, NO inline `style=""` attributes; everything goes in `editor.css` /
  `editor.js`). It talks to the Python API in `editor/server.py`.
- The public article is rendered by `src/components/PostView.astro`: `article.post > header.post-header (h1,
  p.post-meta with <time> + "X min de lectura", Tags chips as static span.tag-chip)`, optional `img.post-cover`,
  then `<div class="prose">` with the rendered Markdown (`Prose.astro`). Images with a Markdown title become
  `<figure class="prose-figure"><img loading=lazy decoding=async><figcaption>title</figcaption></figure>` (see
  `src/lib/rehype-figure.mjs`); images without title stay bare `<img>`.
- Typography/tokens for the public article live in `src/styles/tokens.css` (light theme values: `--color-paper
  #f8f5ef`, `--color-ink`, `--color-muted`, `--color-rule`, `--color-accent #d0101a`, `--text-md`, `--text-section`,
  `--text-title`, `--text-sm`, `--space-*`, `--radius-card`, `--rule-hair`, tag tints `--tag-*`) and
  `src/styles/global.css` (`.post-header`, `.post-meta`, `.post-cover`, `.prose`, `.prose h2::after`,
  `.tag-chip[data-tag=…]`). Read them and COPY the light values/rules you need into the preview scope; do not
  import site CSS (it is inlined in the public HTML and unavailable to `/admin/`).
- Reading time on the site = `Math.max(1, Math.ceil(words / 200))` after stripping fenced/inline code and non
  letters/numbers (`calculateReadingTime` in `src/lib/posts.ts`). The preview must use the same formula.

## 1. Editor always light

- `admin/editor.css`: `:root { color-scheme: light; }` (remove `light dark`), DELETE the
  `@media (prefers-color-scheme: dark) { … }` token block and any other dark-only rule. The editor must look
  identical whether the OS is in dark or light mode. Keep the existing light palette values.

## 2. Live preview pane

Layout (`admin/index.html` + `editor.css`):
- `.workspace` becomes two columns on wide screens: the form on the left, a new `<aside class="preview-pane"
  aria-label="Vista previa">` on the right (sticky, its own vertical scroll, same card look as the form, with a
  header line "Vista previa" and a small hint "Así se verá publicado"). On narrow screens (≤ 1000px) the preview
  stacks below the form. The post sidebar keeps working as today.
- Inside: `<div id="preview" class="preview-article"></div>`.

Behaviour (`admin/editor.js`, vanilla, CSP-safe):
- Re-render the preview live (debounced ~150 ms) on any `input`/`change` of title, description, date, lang, tags,
  draft, cover and body; also right after loading a post and after "Nuevo post"/"Quitar portada". When a post is
  loading/empty, the preview shows placeholders in a muted style ("Título del post", "Escribe el contenido…").
- The preview article mirrors the real post page:
  1. `<h1 class="pv-title">` with the title (placeholder when empty).
  2. `<p class="pv-meta">`: date formatted like the site (`Intl` es-CO / en-US, long day-month-year, matching
     `formatDate` in `src/lib/posts.ts`) + ` · N min de lectura` / `N min read` computed with the site formula
     (200 wpm after stripping code). If `updated` is not editable, ignore it.
  3. Tag chips: `<span class="tag-chip" data-tag="…">` using the same tint mapping as the site (`ia` cyan, `llms`
     red, `infraestructura` yellow, `homelab` pink, `seguridad` ink, unknown → neutral); copy those tokens into
     the preview scope.
  4. Cover: `<img class="pv-cover">` when the cover field is non-empty (16:9-ish, rounded, bordered like
     `.post-cover`).
  5. `<div class="preview-prose">` with the Markdown rendered to HTML by a small dependency-free renderer, safe by
     construction: HTML-escape every text/attribute value (no raw HTML pass-through), sanitize link/image URLs
     (allow only `https://`, `http://`, `mailto:`, `/…`, `#…`; otherwise render as plain text/escape). Support:
     - paragraphs (soft line breaks → space), ATX headings `#`…`####`,
     - **bold**, *italic*, ~~strike~~, `inline code`,
     - fenced code blocks ```lang … ``` (escaped, `<pre><code class="language-lang">`),
     - links `[txt](url)`, images `![alt](url "title")` → `<figure class="prose-figure"><img …><figcaption>title
       </figcaption></figure>` when title present, else bare `<img loading="lazy" decoding="async">` inside the
       paragraph (mirror `rehype-figure.mjs`),
     - blockquotes `>`, horizontal rule `---`, unordered lists (`-`, `*`, `+`) and ordered lists (`1.`), one level
       of nesting is enough; tables may stay as plain paragraphs (not used in the blog).
  6. If "Borrador" is checked, show a small "Borrador · no visible en el sitio" badge at the top of the preview.
- Preview typography: copy the public `.prose` rules into `.preview-prose` (font-size `--text-md`, line-height
  1.7, paragraph/list/blockquote/rule/code/`pre`/links/`img` border+radius, `figure`/`figcaption`, h2 section size
  with the 3px accent bar, h3 title size) and the `.post-header`/`.post-meta`/`.post-cover` look into
  `.preview-article`/`.pv-*`, using light-theme values only. Define the needed CSS custom properties inside
  `.preview-pane { … }` (e.g. `--pv-paper`, `--pv-ink`, …) so the preview looks like the real site's paper card
  even though the editor chrome has its own palette; the preview card should sit on a light paper background with
  ink text, matching the public post.
- Accessibility: preview container is not `aria-live` (avoid screen-reader spam); the aside has an
  `aria-label`; placeholder classes are visual only.

## 3. CSP + cache version

- `nginx.conf`: in the `$csp_header` map, the `~^/admin` entry `img-src 'self'` → `img-src 'self' https:` so
  external images referenced in Markdown also render in the preview (keep everything else identical).
- `admin/index.html`: bump the versioned assets to `editor.css?v=4` and `editor.js?v=4` (they are `no-store`
  anyway).

## 4. Checks (run and report)

1. `node --check admin/editor.js` passes; `python3 -m py_compile editor/server.py editor/publish.py` passes.
2. `grep -n "prefers-color-scheme\|color-scheme" admin/editor.css` → only `color-scheme: light` remains, no dark
   media query, no dark tokens.
3. No inline JS/CSS added: `grep -n "<script\|style=" admin/index.html` shows only the external
   `/admin/editor.js?v=4` script tag and no `style=` attributes; `admin/editor.js` contains no `innerHTML` of
   unescaped input (the renderer builds HTML from escaped strings only) and no `eval`/`new Function`.
4. `npm run build` still completes (site untouched, sanity) and
   `node /home/chewi/build/hallmark/skills/hallmark/scripts/sloplint.mjs dist` stays at 0 FAIL.
5. Renderer smoke test in Node: because the renderer must run in the browser, structure it so it can be imported
   from a tiny `node --input-type=module` script if possible (e.g. attach it as `window.__previewRender` and guard
   `document` usage) OR paste the pure `renderMarkdown` function into a temp script and verify these cases print
   the expected HTML: heading, bold/italic, inline code, fenced block, link, image with title → figure+figcaption,
   image without title → bare img, blockquote, list, `---`, and that `<script>alert(1)</script>` in the text is
   escaped. Delete the temp script afterwards. Report the output.
6. Report changed files + diff stat.

## Out of scope

Server-side rendering of the preview, iframes to the public site, syntax highlighting, editor dark theme,
tables, WYSIWYG editing, autosave.
