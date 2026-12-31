# SPEC-12 — Remove `/about/`; redirect it to chewi.dev

Darwin does not want an About page on the blog: `https://blog.chewi.dev/about/` must not exist as a page and
must redirect to `https://chewi.dev/`.

## Changes

1. **Delete the pages**: remove `src/pages/about.astro` and `src/pages/en/about.astro`.
2. **301 redirects at nginx** (`nginx.conf`, served as `/etc/nginx/conf.d/default.conf`): add exact-match
   locations placed before the site locations:
   - `location = /about/ { return 301 https://chewi.dev/; }`
   - `location = /en/about/ { return 301 https://chewi.dev/; }`
   - Also cover the no-slash forms `/about` and `/en/about` (either a second pair of exact locations or a
     location that matches both) so visitors never land on a 404.
   - Do not break the existing headers/CSP/caching of the rest of the site; no other location changes.
3. **Navigation and dead code**:
   - Remove the About link from `src/components/Header.astro` for both languages (nav keeps Índice / chewi.dev /
     language switch / theme toggle).
   - Remove the now-unused `aboutTitle`, `aboutDescription`, `aboutAria` i18n keys, the `/about/` and
     `/en/about/` entries in `src/lib/seo.ts` (`pageAlternates` map) and the `aboutJsonLd` helper plus any
     import that becomes unused (check `Base.astro`, `PostView.astro` and others for `/about/` references,
     including breadcrumbs or JSON-LD).
   - `/about/` must not appear in `dist/sitemap-0.xml` or any generated page.
4. **Docs**: add a short note in `README.md` (English) that `/about/` and `/en/about/` are 301-redirected to
   `https://chewi.dev/` and the blog has no About page; mention the redirect in `SPEC-4.md`'s site-structure
   note if it lists the routes.

## Acceptance criteria

1. `npm run build` succeeds and `dist/about/index.html` / `dist/en/about/index.html` do not exist.
2. `dist/sitemap-0.xml` contains no `/about/` URL; no HTML in `dist/` links to `/about/`.
3. Against the running container (`nginx.conf` in place): `curl -sI http://127.0.0.1:8085/about/` and
   `http://127.0.0.1:8085/en/about/` (and the no-slash variants) return `301` with
   `Location: https://chewi.dev/`; `/`, `/blog/`, `/archivo/`, a post URL, `/rss.xml`, `/admin/` and
   `/api/session` keep their current status codes (200/200/200/200/200/200/401).
4. The header renders without an About link in ES and EN, with the other nav items intact.
