# SPEC-4 — Chronological archive without tags in production + light theme by default

Changes requested by Darwin (29-Dec-26):

1. The public blog is a pure chronological archive: from the newest post to the oldest. No tag pages,
   no filters, no tag links.
   - Remove the `/tags/[tag]/` route.
   - Tag chips are rendered as static text (`<span class="tag-chip">`), with no `href`, no link hover.
   - `tags` stays in the frontmatter, in the schema (`content.config.ts`), in the RSS feed (`categories`) and in
     the editor API (`GET /api/posts`): it is internal classification for future queries.
2. Light theme by default, always. The `<head>` script ignores `prefers-color-scheme`: it is dark only if
   `localStorage['theme'] === 'dark'` (explicit choice by the person using the button). A single `theme-color`, light.

Acceptance criteria:
- `npm run build` with no errors; `dist/` with no `tags/`; zero `href="/tags/` in the HTML.
- The served HTML contains `dataset.theme = stored === 'dark' ? 'dark' : 'light'` and no `prefers-color-scheme`.
- The toggle still works and persists the preference; with a clean `localStorage` (and an OS in dark mode) the page
  loads in light.
## Deployment fix found while verifying

`/data/site/current` kept the build from the previous image after `docker compose up` of a new image
(the entrypoint only copied `build-initial` when there was no `current`), so the new code never reached the site.
Now `server.py` fires `publish.manager.trigger()` on startup (it rebuilds with the image's code + the posts from
`/data/posts` in ~8 s and does the atomic swap), and `_prune_builds()` leaves only the current build and 2
previous ones in `/data/site`.

## Note (SPEC-10): public pages no longer render tags at all

Tag chips were removed from the public views (`PostView.astro` and `PostCard.astro`) and from the editor live
preview; `Tags.astro` and its `.tag-chip` CSS were deleted. Tags remain internal metadata in the database,
frontmatter, `GET /api/posts` and RSS `categories`, but public HTML pages contain no tag labels or chips.

## Note (SPEC-12): `/about/` removed and redirected

The blog has no About page. `/about/` and `/en/about/` (with or without the trailing slash) are
301-redirected to `https://chewi.dev/` by nginx; no `/about/` route is generated in the site build.
