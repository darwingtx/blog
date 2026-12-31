# SPEC-10 — Editor publish state + spinner, Markdown toolbar, no public tags

Three independent editor/site changes requested by Darwin after publishing his first post.

## 1. Publish state gets stuck on "Publicando…"

Observed: after publishing, the form message stays forever on `Publicando… · HH:MM:SS` even though the build
already finished and the site is live (the bottom status bar correctly says `Estado: ok`).

Cause: `admin/editor.js` writes `Publicando… · <time>` when `POST /api/publish` is accepted, and
`pollStatus()` only stops the timer when the build settles — it never updates the message. The same message is
also left behind if the polling stops early.

Required behaviour (single visual state for "a build is in flight"):

- While a build is pending or running, show a **spinner** (pure CSS, `admin/editor.css`, respecting
  `prefers-reduced-motion`) next to the bottom status text and inside the form message area, and the message
  reads `Publicando…`. The `Estado:` line reads `Estado: building` with the spinner too.
- When the polled build settles:
  - `ok` → message becomes `Publicado · HH:MM:SS` (never leave `Publicando…` on screen), spinner removed,
    `Estado: ok`.
  - `error` → message becomes `Error al publicar: <error>` styled as an error, spinner removed.
- Polling must also cover the case where the build finished **before** the first poll tick: if the status is
  already settled and its `build` differs from the one captured before the action, treat it as done
  immediately; if `build` did not change, keep polling for at most ~15 s and then stop (showing the last
  settled state instead of spinning forever).
- The spinner state must survive a page reload while a build is running (`fetchStatus()` on login already
  restarts polling when `status === 'building'` — keep that and make it render the spinner/message too).
- No inline styles or inline scripts (CSP forbids them); all visual state through classes in `admin/editor.css`
  and class toggling in `admin/editor.js`.

## 2. Markdown toolbar above the body editor

Add a toolbar directly above the Markdown textarea (`#f-body` in `admin/index.html`) with buttons for the
common writing actions:

- `H2`, `H3` (insert/convert the current line into an ATX heading)
- **Negrilla** (`**text**`), *Itálica* (`*text*`), `~~Tachado~~`
- Lista viñetas (`- `), Lista numerada (`1. `), Cita (`> `)
- Código en línea (`` `code` ``), Bloque de código (fenced ``` block)
- Enlace `[texto](https://)`, Separador (`---`)

Rules:

- Each button is `type="button"` (never submits the form), with `title` tooltip in Spanish and `aria-label`.
- With a selection: wrap the selected text (inline formats) or prefix every selected line (headings, lists,
  quote). Without a selection: insert a placeholder and select it so typing replaces it.
- After inserting, restore focus to the textarea, move the caret sensibly (inside the wrapped text or after
  the inserted block), and dispatch an `input` event so the existing live preview updates and the dirty flag
  sets.
- Keyboard shortcuts inside the textarea: Ctrl/Cmd+B = bold, Ctrl/Cmd+I = italic.
- Keep the existing **Insertar imagen** button and image panel working as they are.
- Styling follows the editor's light-only look (`admin/editor.css`, existing tokens, no literal colours
  outside the existing palette blocks). The toolbar wraps on narrow screens and stays readable at 390 px.

## 3. Public site must not show tags to readers

Tags are internal metadata now: remove the tag chips from the public views:

- `src/components/PostView.astro`: drop the `<Tags … />` chip row from the post page.
- `src/components/PostCard.astro`: drop the `<Tags … />` chip row from the list cards.
- `src/components/Tags.astro` and its `.tag-chip` styles: remove the component and the dead CSS (keep the
  colours tokens; nothing else uses them). If something still imports it, fix the import.
- The editor live preview (`admin/editor.js` preview renderer) mirrors the public post, so it must stop
  rendering the tag chips too (the Tags field in the form stays).
- Tags stay in the database/frontmatter, in `GET /api/posts`, and as RSS `categories` — only the rendered
  public pages lose them.
- Update `README.md` (English) and add a short note in `SPEC-4.md` that public pages no longer render tags.

## Acceptance criteria

1. `npm run build` succeeds and `dist/index.html`, `dist/blog/<slug>/index.html` contain no `tag-chip` markup or
   tag label text; `dist/rss.xml` still carries `<category>` entries when a post has tags.
2. A post page still renders title, date, reading time, cover, body; list card still renders date and title.
3. In the editor: clicking **Publicar** shows a spinner + `Publicando…`; when the build finishes the spinner
   disappears and the message shows `Publicado · HH:MM:SS`; the `Estado:` line shows `ok`. Simulate an error
   build (invalid frontmatter in a post) and confirm the message shows `Error al publicar: …`.
4. Reloading the editor while a build is running shows the spinner and `Publicando…` again, and clears when the
   build finishes.
5. Toolbar: bold with a selection → `**selection**`; bold without a selection → `**texto**` selected; H2 prefixes
   `## `; quote prefixes `> `; inline code wraps in backticks; block code wraps in a fenced block; link inserts
   `[texto](https://)`; separator inserts `---`. Preview updates after every action; Ctrl/Cmd+B and Ctrl/Cmd+I
   work.
6. No CSP violations in the browser console on `/admin/` (no inline handlers/styles added).
