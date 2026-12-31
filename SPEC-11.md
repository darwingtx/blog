# SPEC-11 — Author card at the end of every post

Darwin wants an author card at the bottom of each article: his photo, name, a short line and his social links.

## Data

- Add an `author` block to `src/data/site.ts` (single source of truth, used by the component):
  - `name`: `Darwin Castaño`
  - `photo`: `/avatar-darwin.webp` (already present in `public/avatar-darwin.webp`, 460×460 WebP, copied from
    chewi.dev's `avatar-2026.webp`)
  - `photoAlt.es` / `photoAlt.en`: localized alt text (`Foto de Darwin Castaño` / `Photo of Darwin Castaño`)
  - `bio.es` / `bio.en`: one short line — ES `Escribo sobre mis aprendizajes, experiencias, proyectos,
    tecnología, ciencia e historia.`, EN `I write about my learnings, experiences, projects, technology,
    science and history.`
  - `links`: ordered list of `{ label, href, icon? }`: GitHub (`https://github.com/darwingtx`), LinkedIn
    (`https://www.linkedin.com/in/darwincastao`), `chewi.dev` (`https://chewi.dev`), email
    (`mailto:dc162005@gmail.com`). Reuse the links already in `site.links` instead of duplicating URLs.
  - Localized link labels: ES `Correo`, EN `Email`; the other labels are proper nouns.

## Component and placement

- New `src/components/AuthorCard.astro` taking `lang` (and `alternates`/nothing else it cannot derive).
- Rendered from `src/components/PostView.astro` **after the article body and share/back links, as the last
  block of the article column** — so it appears on both `blog/<slug>/` and `en/blog/<slug>/`, never on index,
  archive or about pages.
- Markup: `<aside class="author-card" aria-label="Sobre el autor">` (localized label) with
  `<img class="author-card-photo" src="/avatar-darwin.webp" alt="…" width="72" height="72" loading="lazy"
  decoding="async">`, a `<p class="author-card-name">`, a `<p class="author-card-bio">` and a
  `<ul class="author-card-links">` of `<a>` elements. External links get `rel="me noopener"` and
  `target="_blank"`; the email link is a plain `mailto:`.

## Styling (`src/styles/global.css`, tokens only)

- A card on the site's own surfaces: `border: var(--rule-hair) solid var(--color-rule)`,
  `background: var(--color-card)`, `border-radius: var(--radius-card)`, padding from the existing space tokens,
  `margin-top` from the prose rhythm. Photo as a 72px circle (`border-radius: 50%`, `object-fit: cover`) or
  rounded square, with a hairline border. Name in ink, bio in `--color-muted` at the small text size, links as
  an inline wrapped row in the accent colour with the site's link hover treatment.
- Layout: flex row (photo left, text right) that collapses cleanly at 390 px (photo on top or a narrower
  photo, links wrapping, no horizontal scroll).
- Works in light and dark themes using only existing tokens; NO literal colours; do not touch the hallmark
  stamp on line 1 of `global.css`.
- No external requests: the photo is the local WebP in `public/`. No inline styles (CSP).

## Acceptance criteria

1. `npm run build` succeeds; with a temporary test post (has `tags`), `dist/blog/<slug>/index.html` and
   `dist/en/blog/<slug>/index.html` contain the `author-card` element, the avatar `img` with `width="72"`
   `height="72"`, the localized alt, the name `Darwin Castaño`, the bio and anchors to GitHub, LinkedIn,
   chewi.dev and `mailto:dc162005@gmail.com` (remove the test post afterwards).
2. `dist/index.html`, `dist/blog/index.html`, `dist/en/index.html`, `dist/en/blog/index.html` and
   `dist/about/index.html` do NOT contain `author-card`.
3. No `http://`/`https://` asset requests added (no external fonts/images); the only new asset request is
   `/avatar-darwin.webp`.
4. Card is readable at 390 px with no horizontal overflow, in light and dark themes.
5. `README.md` (English) mentions the author card component and the `site.author` data.
