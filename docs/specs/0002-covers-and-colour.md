# SPEC-2 — color + image previews (blog.chewi.dev)

Follow-up to SPEC.md. Reference Darwin pointed at: https://www.no.lol/ (Lauren Tan's blog): warm paper background,
a strong accent colour in headings, coloured pill tags, and a cover image on each post card. Keep the reading-first
layout and the Hallmark Floor (all colour/font via tokens, no literal colours outside the token block, keep the
Hallmark stamp as the first comment of global.css, never minify CSS).

## What to add

1. **Cover images in the post list.** `PostCard.astro` renders `post.data.cover` as a wide 16:9 image (1200x630,
   `width`/`height` set, `loading="lazy"`, `decoding="async"`, `alt=""`), rounded 8px, above the title, full column
   width. Cards with no cover keep the current text-only layout (no placeholder box). Hover: the card title link
   underline + cover slightly scales (transform only, respect reduced motion) — subtle, no `transition: all`.
2. **Cover on the post page** at the top of the article, above the h1 if it reads better, keeping the meta row.
3. **Per-post `og:image`**: when a post has `cover`, Base.astro uses it (absolute URL) for `og:image`/`twitter:image`
   instead of the site default; otherwise the existing default.
4. **Colour, from the chewi.dev palette, through tokens only.** Add tokens in `tokens.css` for the extra hues
   already defined in the project (`--color-cyan: #00d1ea`, `--color-pink: #ff2e88`, `--color-highlight: #ffe14d`,
   plus a `--color-accent-soft` tint) and use them:
   - Post card meta (date · reading time): accent colour (`--color-accent`), small text.
   - Tags: pill chips with a coloured background tint per tag (deterministic by tag name, from a small map:
     ia→cyan tint, llms→red tint, infraestructura→yellow tint, homelab→pink tint, seguridad→ink tint; fallback
     neutral) with ink text and a 1px border of the same hue. Keep AA contrast: tinted backgrounds must be light
     enough for `--color-ink` text (use `color-mix` in the token or light hexes like #e6fafd, #fde6e8, #fff7cc, #ffe6f0).
     In dark theme use low-alpha tints (e.g. `color-mix(in srgb, var(--color-cyan) 18%, transparent)`) and light text.
   - Post page: the title underline/mark in accent, the h2 section headings with a short 3px accent bar before them
     or a coloured underline (one idea, pick the calmer one), blockquote left border in accent, `::selection`
     stays yellow, links in body text get an accent underline on hover/focus.
   - Header: wordmark keeps ink; add a small accent rule or dot; nav link hover in accent. Do not add decorative
     gradients for their own sake; colour lives on type, chips and small rules.
   - Dark theme must be checked: paper #0e0e13, ink #f3efe6, accent #ff4757; the tints and chips must still read.
5. **Covers for the 3 published posts** (files already in `public/covers/`): add `cover:` to the frontmatter:
   - `2026-12-20-llama-cpp-cluster-bajo-costo.md` → `/covers/cluster.svg`
   - `2026-12-22-homelab-deployment-astro.md` → `/covers/homelab.svg`
   - `2026-12-26-agentes-de-ia-en-produccion.md` → `/covers/agentes.svg`
   Leave the draft without a cover (it must still be excluded).
6. **Content schema**: `cover` stays optional, but validate it starts with `/` (internal path) — adjust the schema.
7. **Docs**: add a short section to README.md: how to add a cover (1200x630, `public/covers/slug.svg|png`), the
   palette tokens available, and the tag colour map.

## Acceptance

- `npm run build` clean; `node /home/chewi/build/hallmark/skills/hallmark/scripts/sloplint.mjs dist` →
  0 FAIL (WARN must not increase vs 0).
- Cover renders on `/` cards and on `/blog/<slug>/` (check the HTML: `<img ... src="/covers/cluster.svg"` with
  width/height and loading=lazy).
- `/blog/<slug>/` has `<meta property="og:image" content="https://blog.chewi.dev/covers/...">`.
- No literal hex colours added outside `tokens.css`; no external requests; still no client JS beyond the theme
  script and the progress bar.
- Mobile 390px: cover sits in the column with no overflow; chips wrap.
