# Security & Code Quality Audit — blog.chewi.dev

| | |
|---|---|
| **Date** | 2026-12-29 |
| **Commit audited** | `2921ba8` (master), astro 7.5.4 installed / `^7.4.5` declared |
| **Scope** | `src/**`, `astro.config.mjs`, `nginx.conf`, `Dockerfile`, `.dockerignore`, `.gitignore`, `scripts/nuevo-post.mjs`, `package.json`, `package-lock.json`, `tsconfig.json`, tracked log files |
| **Not in scope / not inspected** | Server-side deploy pipeline (cron job, `docker compose`/run flags, Cloudflare Tunnel and dashboard settings) — it is not in this repository. Findings that depend on it are marked as such. |
| **Changes made** | Only this file. No other file was modified. |

### Severity scale

| Level | Meaning in this project |
|---|---|
| **Critical** | Exploitable now, trivially, with significant impact. |
| **High** | Should be fixed before the next deploy. Internet-reachable weakness, or a supply-chain gap that is cheap to close. |
| **Medium** | Real weakness that is currently contained by a trust assumption or by the deployment (e.g. single trusted author, Cloudflare in front). Becomes High if that assumption changes. |
| **Low** | Hardening, hygiene, correctness or maintainability issue with limited direct impact. |
| **Info** | Observation, no action required. |

### Headline

**No directly exploitable XSS was found in the Astro components.** Every `{expression}` is auto-escaped by Astro, and there is no `set:html`, `innerHTML`, `eval` or interpolated inline script anywhere in `src/`. The one raw-HTML sink is the Markdown body, which is rendered unescaped by design — and nothing (no CSP, no sanitisation) would contain it if a malicious post ever got committed.

The most urgent item is the runtime image: `nginx:1.27-alpine` is an end-of-life branch with no upstream fixes since June 2025, and it sits inside the vulnerable range of several published 2026 CVEs.

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 1 |
| Medium | 4 |
| Low | 17 |
| Info | 3 |

### Summary table

| ID | Sev. | Area | Finding | Location |
|---|---|---|---|---|
| N-1 | **High** | Docker | Runtime base image `nginx:1.27-alpine` is EOL; unpatched CVEs | `Dockerfile:13` |
| X-1 | Medium | XSS / Markdown | Raw HTML in `.md` is rendered unescaped, with no sanitisation | `src/pages/blog/[slug].astro:56`, `astro.config.mjs:15`, `src/content.config.ts:8-19` |
| N-2 | Medium | nginx | No Content-Security-Policy anywhere | `nginx.conf:1-22` |
| D-1 | Medium | Supply chain | Base image tags float (`node:22-alpine`, `nginx:1.27-alpine`), not pinned by digest | `Dockerfile:2`, `Dockerfile:13` |
| D-2 | Medium | Supply chain | `npm ci` executes lifecycle scripts of every dependency during builds on the production host | `Dockerfile:8` |
| N-3 | Low | nginx | No `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` | `nginx.conf:1-22` |
| N-4 | Low | nginx | `server_tokens` not disabled | `nginx.conf:1-22` |
| N-5 | Low | nginx | Cache-Control gaps: HTML has none, `/_astro/` rule is dead, unhashed images cached 7 days | `nginx.conf:13-21` |
| N-6 | Low | nginx | Custom `404.html` is never served | `nginx.conf:19-21` |
| N-7 | Low | nginx | RSS/sitemap are not gzipped (`text/xml` missing from `gzip_types`) | `nginx.conf:9` |
| N-8 | Low | nginx | Dotfiles would be served if present in the web root | `nginx.conf:19-21` |
| N-9 | Low | nginx | No `server_name`; container's nginx master runs as root | `nginx.conf:1-2`, `Dockerfile:13-16` |
| S-1 | Low | Script | Title is written into YAML frontmatter with incomplete escaping | `scripts/nuevo-post.mjs:39-42` |
| S-2 | Low | Script | `existsSync` check + `writeFileSync` is a TOCTOU; overwrite guard is not atomic | `scripts/nuevo-post.mjs:32-35`, `:53` |
| C-1 | Low | Components | Tags/slugs interpolated into `href` without URL-encoding or charset validation | `src/content.config.ts:13`, `src/components/PostCard.astro:17,22`, `src/pages/blog/[slug].astro:45,66,74`, `src/pages/archivo.astro:32`, `src/pages/tags/[tag].astro:16`, `src/lib/posts.ts:20-22` |
| C-2 | Low | Components | `cover` is not validated as a URL/path | `src/content.config.ts:16`, `src/layouts/Base.astro:28`, `src/pages/blog/[slug].astro:50` |
| C-3 | Low | Components | `localStorage.getItem` in the pre-paint script is not guarded (throws in storage-blocked contexts) | `src/layouts/Base.astro:38-39` |
| K-1 | Low | Config | `SITE_URL` is unvalidated; `blog.chewi.dev` is hard-coded in several places that ignore it | `astro.config.mjs:5`, `src/layouts/Base.astro:27,45,48,56`, `src/components/Header.astro:7`, `src/data/site.ts:7` |
| K-2 | Low | Config | `cssMinify: false` + `inlineStylesheets: 'always'` duplicate ~17 KB of CSS (and Hallmark comments) in every page | `astro.config.mjs:11`, `:13` |
| P-1 | Low | Dependencies | `npm audit`: 2 high, 3 moderate (build-time only, not reached by this project's build) | `package.json:16-20`, `package-lock.json` |
| G-1 | Low | Repo hygiene | ~580 KB of tool logs are committed, contain local paths, and are not in `.dockerignore` | `run-hallmark.log`, `run.log`, `.hallmark/log.json`, `.dockerignore:1-5`, `.gitignore:1-5` |
| P-2 | Low | Process | No dependency updates or audit gate before deploys | `package.json` (no CI config in repo) |
| I-1 | Info | Content | Draft post text is committed to git | `src/content/blog/2026-12-18-borrador.md` |
| I-2 | Info | Config | `engines` is advisory only | `package.json:6-8` |
| I-3 | Info | Repo | Untracked session log `run-audit.log` present in the working tree | `run-audit.log` |

---

## 1. XSS / template injection in Astro components and Markdown

### What was checked and found safe

| Check | Result |
|---|---|
| `set:html`, `set:text`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function` | **None** in `src/`. Every value is interpolated with `{expr}`, which Astro HTML-escapes by default. |
| Inline scripts (`Base.astro:37-40`, `Base.astro:77-90`, `ThemeToggle.astro:11-31`) | **Static text, no injection path.** They contain no interpolated values. Verified in `dist/`: `{ passive: true }` and the template literal `${progress}` were emitted verbatim, so Astro does not evaluate template expressions inside these scripts. |
| `title` / `description` / `tags` / `site.*` in attributes and text | Escaped by Astro. Titles containing quotes or `<` are emitted as entities. |
| `robots.txt.ts`, `rss.xml.ts` | Constant output / XML-escaped by `@astrojs/rss`; `customData` is a literal string. |
| `syntaxHighlight: false` | No syntax highlighter injecting inline HTML/styles into code blocks. |
| `favicon.svg`, CSS | No scripts, no external `url()`/`@import` (only local `tokens.css`, `base.css`). |
| Drafts | Excluded from the production build (`src/lib/posts.ts:27`); verified `dist/blog/` contains only the 3 published posts. |

### X-1 — Raw HTML in Markdown is rendered unescaped, with no containment · **Medium**

- **Location:** `src/pages/blog/[slug].astro:56` (`<Content />`), `astro.config.mjs:15`, `src/content.config.ts:8-19`
- **Evidence:** Tested with the installed astro 7.5.4 in a throwaway project. A `.md` body containing `<script>window.__pwn = 1</script>`, `<img src=x onerror="…">` and `<iframe src="https://evil.example">` was emitted **byte-for-byte** into the built HTML.
- **Impact:** Anyone who can commit a post file can execute arbitrary JavaScript in every visitor's browser (stored XSS): deface the site, redirect to phishing pages, abuse the trust of the `chewi.dev` domain name. Markdown link titles, frontmatter `title`/`description` and tags are *not* affected — only the body.
- **Why Medium, not High:** Today the trust boundary is GitHub write access to this repository, i.e. you. This becomes **High** the moment content comes from a less trusted source: guest posts, a CMS/web editor, an AI agent that drafts posts, or a compromised GitHub account/token.
- **Fix (do both):**
  1. **Contain it in the browser with a CSP** — see N-2. A CSP without `'unsafe-inline'` for scripts turns an injected `<script>` or `onerror=` into a console error.
  2. **If/when content sources widen, sanitise the body.** Note that Astro 7 renders Markdown with **Sätteri**, not remark/rehype, so `rehype-sanitize` is no longer a drop-in: either port to a Sätteri HAST plugin that strips `script`/`iframe`/`object`/`on*` attributes, or switch to the `unified()` processor with `@astrojs/markdown-remark` and `rehype-sanitize` (see the Astro docs guides "Markdown processor plugins" and "Setting up a Markdown processor"). Not needed while you are the only author.

### C-1 — Tags and slugs are interpolated into URLs without encoding or validation · Low

- **Location:** `src/content.config.ts:13` (`tags: z.array(z.string())`), `src/components/PostCard.astro:17,22`, `src/pages/blog/[slug].astro:45,66,74`, `src/pages/archivo.astro:32`, `src/pages/rss.xml.ts:17`, `src/lib/posts.ts:20-22`
- **Issue:** Astro escapes the attribute, so this is **not XSS**. But the tag is used both as a URL path segment and as link text. A tag such as `c#`, `a?b`, `two words` or `foo/bar` produces a link that does not resolve to the page that was generated (404), and `README.md:34` only asks for lowercase hyphenated tags by convention.
- **Fix:** enforce the convention in the schema so the build fails instead of shipping a broken link:

  ```ts
  // src/content.config.ts
  const slugLike = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  tags: z.array(z.string().regex(slugLike, 'tags: minúsculas, sin espacios, separadas con guiones')).default([]),
  ```

  Apply the same check to slugs (fail the build in `slugFromId` if the result does not match `slugLike`), or wrap with `encodeURIComponent(post.slug)` where it is used in `href`.

### C-2 — `cover` is not validated · Low

- **Location:** `src/content.config.ts:16`, `src/layouts/Base.astro:28`, `src/pages/blog/[slug].astro:50`
- **Issue:** `image.startsWith('http') ? image : new URL(image, siteUrl).href` accepts any scheme and any remote host, and the value is also used as `<img src>`. No XSS path (modern browsers do not run `javascript:` in `<img>`/meta tags), but it allows the page to load an image from an arbitrary third-party host and would break under a strict `img-src 'self'` CSP.
- **Fix:** `cover: z.string().regex(/^(\/|https:\/\/)/).optional()`.

### C-3 — Pre-paint theme script can throw · Low

- **Location:** `src/layouts/Base.astro:38-39` (compare `ThemeToggle.astro:25-27`, which wraps `setItem` in `try/catch`)
- **Issue:** `localStorage.getItem` throws in some storage-blocked contexts (e.g. Safari with cookies blocked). An uncaught exception there leaves the page without a resolved `data-theme` until the toggle script runs. Not a security issue; robustness/consistency.
- **Fix:** wrap the read in the same `try { … } catch {}` used in `ThemeToggle.astro`.

---

## 2. `nginx.conf` hardening

### N-2 — No Content-Security-Policy · **Medium**

- **Location:** `nginx.conf:1-22` (no `add_header` other than `Cache-Control`), `astro.config.mjs:7-17` (no `security.csp`)
- **Issue:** Nothing restricts what the browser may execute or load from the origin. Combined with X-1, a single malicious `<script>` in a post runs unrestrained. The site loads no third-party resources and uses no inline event handlers, so a strict CSP is cheap to adopt — the only inline code is three small scripts and one inline stylesheet.
- **Caveat to know before writing the header:** `frame-ancestors` is ignored in a `<meta>` CSP; it only works as an HTTP header. And the site needs inline scripts, so a hand-written `script-src 'self'` header without the script hashes would break the theme toggle, the reading-progress bar and the pre-paint theme.
- **Fix (two parts):**
  1. Let Astro generate the hashes. The installed 7.5.4 supports `security.csp` (verified in its config schema; it auto-hashes inline scripts and inline styles and emits the policy as a `<meta>` tag in static output):

     ```js
     // astro.config.mjs
     export default defineConfig({
       site,
       output: 'static',
       security: {
         csp: {
           directives: [
             "default-src 'self'",
             "img-src 'self' https:",
             "object-src 'none'",
             "base-uri 'self'",
             "form-action 'none'",
           ],
         },
       },
       // …rest unchanged
     });
     ```

     `script-src`/`style-src` must **not** be listed here — Astro rejects them in `directives` and supplies the hashes itself.
  2. Send the directives a meta tag cannot carry from nginx (included in the full config under N-3). After enabling, run `npm run build`, open a page and confirm the browser console shows no CSP violations, and that the theme toggle and progress bar still work.

### N-3 — Missing baseline security headers · Low

- **Location:** `nginx.conf:1-22`
- **Issue:** No `X-Frame-Options`/`frame-ancestors` (the site can be framed by any page for UI-redressing), no `X-Content-Type-Options: nosniff`, no `Referrer-Policy`, no `Permissions-Policy`. Impact is limited because the site has no cookies, forms or state-changing actions, but these are the standard baseline and cost nothing.
- **Fix:** see the full replacement config below.

### N-4 — `server_tokens` not disabled · Low

- **Location:** `nginx.conf:1-22` (directive absent; default is `on`)
- **Issue:** The `Server` header and nginx error-page footers disclose the exact nginx version, which makes CVE matching trivial. When proxied through Cloudflare the edge overwrites the `Server` header, but error-page bodies still carry it, and any direct access to the container does not.
- **Fix:** `server_tokens off;`

### N-5 — Cache-Control gaps · Low

- **Location:** `nginx.conf:13-15` (`/_astro/`), `:16-18` (images), `:19-21` (`/`)
- **Issues found:**
  1. **HTML, RSS, sitemap and robots.txt get no `Cache-Control` at all.** Browsers then apply heuristic freshness (a fraction of the age since `Last-Modified`), so after a deploy returning visitors can keep seeing the previous version of a page or of the RSS feed for a while.
  2. **The `/_astro/` rule is currently dead code.** With `build.inlineStylesheets: 'always'` (`astro.config.mjs:11`) no hashed assets are emitted — verified: `dist/` has no `_astro/` directory. The rule is correct and worth keeping for when that changes, but today only the image rule ever fires.
  3. `og.png` and `favicon.svg` are not content-hashed yet are cached for 7 days (`max-age=604800` without `immutable`), so replacing `og.png` takes up to a week to reach returning visitors.
- **Fix:** `public, max-age=0, must-revalidate` for HTML/XML/text (browsers then revalidate with `ETag`/`Last-Modified` and get cheap `304`s), keep `immutable` for `/_astro/`, see the full config below.

### N-6 — The custom 404 page is never shown · Low

- **Location:** `nginx.conf:19-21`
- **Issue:** `try_files … =404` correctly returns a real 404 status, but without `error_page 404 /404.html;` nginx shows its built-in error page. The Astro `404.astro` page is built (`dist/404.html`) but unreachable.
- **Fix:** `error_page 404 /404.html;`

### N-7 — RSS and sitemap are not compressed · Low

- **Location:** `nginx.conf:9`
- **Issue:** `gzip_types` lists `application/xml` but nginx serves `.xml` files as `text/xml` (and `.rss` as `application/rss+xml`). Those responses are sent uncompressed even though `rss.xml` (1.9 KB) is above `gzip_min_length`.
- **Fix:** add `text/xml application/rss+xml` to `gzip_types`.

### N-8 — Dotfiles would be served · Low

- **Location:** `nginx.conf:19-21`
- **Issue:** If a dotfile (`.env`, `.htaccess`, a stray `.git` directory) ever ends up in the web root, nginx serves it like any other static file. Nothing sensitive is there today (`.git` and `.env` are excluded from the image), so this is defence in depth.
- **Fix:** `location ~ /\. { deny all; }`.

### N-9 — Minor nginx/container items · Low

- `nginx.conf:1-2`: no `server_name`; the block answers to any `Host`. Set `server_name blog.chewi.dev;`.
- `Dockerfile:13-16`: no `USER`; the nginx master process runs as root in the container (workers drop to `nginx`). Optional hardening: build `FROM nginxinc/nginx-unprivileged:1.30-alpine`, use `listen 8080;` and `EXPOSE 8080`. This needs the matching port change on the server side, which is outside this repository.

### Proposed `nginx.conf` (complete, addresses N-2 … N-9)

```nginx
# conf.d/*.conf is included inside http {}, so `map` is valid here.
# Deciding Cache-Control with a map keeps every add_header at server level.
# (nginx does NOT inherit add_header into a location that declares its own —
# that is the classic reason security headers "disappear" on asset URLs.)
map $uri $cache_control {
    default                                      "public, max-age=0, must-revalidate";
    ~^/_astro/                                   "public, max-age=31536000, immutable";
    ~*\.(webp|avif|jpe?g|png|gif|svg|ico|pdf|woff2)$ "public, max-age=604800";
}

server {
    listen 80;
    server_name blog.chewi.dev;
    root /usr/share/nginx/html;
    index index.html;

    # Do not expose the nginx version in headers or error pages.
    server_tokens off;

    # Serve the Astro 404 page on unknown paths.
    error_page 404 /404.html;

    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types text/css text/javascript application/javascript application/xml text/xml application/rss+xml text/plain image/svg+xml font/woff2;

    add_header Cache-Control $cache_control always;

    # `always` keeps the headers on 404/3xx responses too.
    add_header X-Frame-Options "DENY" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;

    # frame-ancestors cannot be delivered through the <meta> CSP Astro emits,
    # so it is sent as a header. Astro's meta policy covers script/style via hashes.
    # Both policies are enforced; this one does not loosen the meta one.
    add_header Content-Security-Policy "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" always;

    # Never serve dotfiles (.env, .git, .htaccess, …).
    location ~ /\. {
        deny all;
    }

    location / {
        try_files $uri $uri/ =404;
    }
}
```

Notes: the two asset `location` blocks are no longer needed because the `map` sets the header for them; `try_files` semantics are unchanged. If you prefer the explicit per-location form instead, repeat all six `add_header` lines inside every location that sets its own header.

If the site is proxied through Cloudflare (as `src/content/blog/2026-12-22-homelab-deployment-astro.md:21` describes), also set HSTS in the Cloudflare dashboard (SSL/TLS → Edge Certificates → HSTS); it belongs at the edge because the origin only speaks plain HTTP to the tunnel.

---

## 3. Dockerfile supply-chain / security

### N-1 — EOL runtime base image · **High**

- **Location:** `Dockerfile:13` — `FROM nginx:1.27-alpine`
- **Evidence:** nginx.org's security advisories page (fetched 2026-12-29) lists 2026 issues whose "Vulnerable" ranges include all of 1.27.x, for example:
  - **CVE-2026-137663** — use-after-free when discarding the request body; vulnerable 0.8.21–1.31.10; fixed in 1.31.11+ / **1.30.9+**. This one is reachable with plain HTTP requests, i.e. by the configuration used here.
  - **CVE-2026-141128**, **-141132**, **-141133** and others in the same range — mostly not reachable with this configuration (no TLS at origin, no `underscores_in_headers`, no `$document_root` in output), but they show the branch is exposed.
  - 1.27 was a *mainline* branch; its last release was 1.27.5 and it stopped receiving fixes in June 2025. None of these will ever be patched there.
- **Mitigating factor:** the container is reached through Cloudflare Tunnel rather than directly, which normalises or drops some malformed requests. It does not make the version supported.
- **Fix:** move to the current stable branch and pin it:

  ```dockerfile
  FROM nginx:1.30-alpine@sha256:<digest>
  ```

  `1.30-alpine` is currently the same image as `stable-alpine` (Docker Hub tag updated 2026-12-14). After pulling, confirm the binary is ≥ 1.30.9 (`docker run --rm <image> nginx -v`). Get the digest with `docker buildx imagetools inspect nginx:1.30-alpine`.

### D-1 — Base image tags are not pinned by digests · Medium

- **Location:** `Dockerfile:2` (`node:22-alpine`), `Dockerfile:13` (`nginx:1.27-alpine`)
- **Issue:** Tags are mutable: `22-alpine` silently moves across Node 22 patch releases and Alpine releases, and anyone who can retag the upstream image changes what your production build runs. The result is also not reproducible — the same commit built on two days can produce different images.
- **Fix:** pin both stages by digest, as shown under N-1 and in the full Dockerfile below, and use Dependabot/Renovate for digest updates (see P-2). Node 22 itself is still a supported LTS line (maintenance until April 2027), so the Node version is fine; only the pinning is missing.

### D-2 — `npm ci` runs install scripts from the whole dependency tree during production builds · Medium

- **Location:** `Dockerfile:8`
- **Issue:** `npm ci` executes the `preinstall`/`install`/`postinstall` scripts of every package in `package-lock.json` — about 300 entries (203 are actually installed on Linux), none of them dev-only because the project declares no `devDependencies`. Per `README.md:58`, builds happen on the server after each push. A malicious lifecycle script in any transitive dependency would therefore execute as part of your deploy, as root inside the build container.
- **Evidence:** in this lockfile the only package with install scripts is `fsevents` (macOS-only, optional), so skipping scripts costs nothing here.
- **Fix:** `RUN npm ci --ignore-scripts`. If a future dependency genuinely needs its install step, allow only that package with `npm rebuild <pkg>`.

### Proposed `Dockerfile`

```dockerfile
# syntax=docker/dockerfile:1
# 1) Build: generates the static site in /app/dist
FROM node:22-alpine@sha256:<digest> AS build
WORKDIR /app
# Canonical domain (canonical, og:url, sitemap). Falls back to astro.config.mjs.
ARG SITE_URL
ENV SITE_URL=$SITE_URL
COPY package.json package-lock.json ./
# Only fsevents (macOS-only) has install scripts in this lockfile; skipping them is safe.
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

# 2) Runtime: 1.30 is the current stable branch (1.27 has had no fixes since June 2025).
FROM nginx:1.30-alpine@sha256:<digest>
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
```

What is already right and worth keeping: multi-stage build; the final image contains only `dist/` and `nginx.conf` (no Node, no `node_modules`, no source, no logs); `npm ci` with a committed lockfile; `.dockerignore` excludes `node_modules`, `dist`, `.astro`, `.git`, `.env`.

---

## 4. Node script safety — `scripts/nuevo-post.mjs`

**Overall:** safe for its purpose. The slug is reduced to `[a-z0-9-]` (`:15-20`), so a title cannot inject path separators and cause path traversal or write outside `src/content/blog/`. It uses only Node built-ins and performs no network access.

### S-1 — Title is embedded in YAML with incomplete escaping · Low

- **Location:** `scripts/nuevo-post.mjs:39` (`tituloYaml`), `:42` (`title: "${tituloYaml}"`)
- **Issue:** Only `\` and `"` are escaped. A title argument containing a newline (possible: `node scripts/nuevo-post.mjs $'line1\nline2'`) breaks the quoted scalar across lines and produces invalid frontmatter, so the build fails with a confusing YAML error. Because the content is still inside the quotes, this does **not** let a title inject other frontmatter keys such as `draft: false` — it is a self-inflicted build break, not an injection into the site. (The input is your own command line, so there is no external attacker.)
- **Fix:** a JSON string is a valid YAML double-quoted scalar and escapes quotes, backslashes, newlines and control characters correctly:

  ```js
  const tituloYaml = JSON.stringify(titulo);
  ```

  and in the template: `title: ${tituloYaml}`.

### S-2 — The "never overwrite" guarantee is not atomic · Low

- **Location:** `scripts/nuevo-post.mjs:32-35` (`existsSync`) and `:53` (`writeFileSync`)
- **Issue:** The check and the write are two steps; a file created in between is overwritten without warning. Unlikely, but `README.md:17` promises that existing files are never overwritten.
- **Fix:** make creation exclusive in one step:

  ```js
  try {
    writeFileSync(archivo, contenido, { encoding: 'utf8', flag: 'wx' });
  } catch (err) {
    if (err.code === 'EEXIST') {
      console.error(`El archivo ya existe: ${archivo}`);
      process.exit(1);
    }
    throw err;
  }
  ```

Minor note (no action needed): titles without Latin letters (e.g. CJK) collapse to the fallback slug `post`, because the transliteration only strips combining accents.

---

## 5. Dependencies and configuration

### P-1 — Vulnerable transitive build dependencies (reported by `npm audit`) · Low

- **Location:** `package.json:16-20`, `package-lock.json`
- **Evidence:** `npm audit` reports 5 vulnerabilities (2 high, 3 moderate), all in the same chain: `astro → svgo → css-select → css-what / domutils`. Installed: `domutils 3.2.2` (high; vulnerable `<=4.0.2`), `css-select 6.0.0`, `css-what 7.0.0` (moderate). The advisories are parser CPU/stack-exhaustion issues on deeply nested input. The latest astro (7.5.4, already installed) and the latest svgo (4.1.0) still depend on these versions, so there is no clean upstream upgrade yet; `npm audit fix --force` would *downgrade* astro to 5.x and must not be used.
- **Why Low:** these are build-time packages, not shipped in the image, and this project never executes svgo — it is only used by `astro:assets` for SVG processing, and the project has no `src/assets/` and no `<Image>`/`getImage` usage. There is no untrusted input at build time.
- **Fix (validated):** add an `overrides` block to `package.json`, then run `npm install` to regenerate the lockfile and `npm run build`. Tested in a throwaway project with the same dependency set: installs cleanly, astro stays at 7.5.4, `npm audit` reports 0 vulnerabilities, svgo's selector-based plugins run correctly on the overridden versions, and `public/favicon.svg` optimises without error.

  ```json
  "overrides": {
    "svgo": {
      "css-select": "^7.0.0",
      "css-what": "^8.1.0"
    }
  }
  ```

  (`css-select@7` itself pulls the fixed `css-what@8` and `domutils@4.1.2`; svgo also depends on `css-what` directly, hence the second entry.) Remove the override once astro bumps svgo.

### P-2 — No dependency update or audit gate before deploys · Low

- **Location:** repository (no CI/Dependabot/Renovate configuration); deploy flow per `README.md:58`
- **Issue:** The server rebuilds on every push, but nothing flags vulnerable or outdated dependencies or base images. N-1 and P-1 were both invisible to the current process.
- **Fix:** enable Dependabot (or Renovate) for npm, GitHub Actions and **Docker** (digest pins included); optionally add a workflow that runs `npm ci --ignore-scripts && npm run build && npm audit --audit-level=high`.

### K-1 — `SITE_URL` is unvalidated and partially ignored · Low

- **Location:** `astro.config.mjs:5`; hard-coded values in `src/layouts/Base.astro:27` (`pageTitle`), `:45`, `:48` (`og:site_name`), `:56`; `src/components/Header.astro:7`; `src/data/site.ts:7`
- **Issue:** Any string from the environment becomes `site`, and therefore canonical URLs, `og:url`, the sitemap and RSS links — with no validation that it is an `https://` origin. Conversely, when `SITE_URL` points at a preview/staging host, the `<title>`, `og:site_name` and header brand still say `blog.chewi.dev`, so canonical and visible identity can disagree. `site.ts` already has a `url` constant that duplicates the config default.
- **Fix:** validate once in `astro.config.mjs` (fail the build on a non-HTTPS or non-URL value) and derive the display name from one place (e.g. `new URL(site).host`).

### K-2 — Unminified CSS is inlined into every page · Low (intentional, but costly)

- **Location:** `astro.config.mjs:11` (`inlineStylesheets: 'always'`), `:13` (`cssMinify: false`)
- **Evidence:** each built page is 20–23 KB, of which roughly 17 KB is the same stylesheet, including the Hallmark comment block, repeated on every page. Not a security issue; it is a bandwidth/performance trade-off, and the comment at `astro.config.mjs:12` shows it is deliberate to keep the Hallmark seal. Also the reason the `/_astro/` cache rule is currently unused (N-5).
- **Options:** enable CSS minification and keep the Hallmark seal as a short HTML comment or in a source file; or switch to `inlineStylesheets: 'auto'`, which would emit hashed files that the existing one-year `immutable` rule already handles. Choose based on whether you prefer fewer requests (current) or less repeated bytes.

### G-1 — Tool logs are committed and copied into the build context · Low

- **Location:** `run-hallmark.log` (524 KB), `run.log` (58 KB), `.hallmark/log.json` (tracked); `.dockerignore:1-5`; `.gitignore:1-5`
- **Issue:** These are agent/tool transcripts from the site's creation. They contain local filesystem paths (`/home/chewi/...` appears 50+ times) and tool internals; they add ~580 KB to every clone and are sent to the Docker daemon on every build because `.dockerignore` does not exclude them. They do **not** end up in the final image. A search for keys, tokens and passwords in them found nothing sensitive (only the word "token" from the blog posts).
- **Fix:** add `*.log` to `.gitignore`, add `*.log` and `.hallmark` to `.dockerignore`, and remove the files from the index with `git rm --cached`.

### Informational

- **I-1** `src/content/blog/2026-12-18-borrador.md`: drafts are correctly excluded from the build, but their text is in git history. If the repository is public, unpublished drafts are public in source form.
- **I-2** `package.json:6-8`: `engines.node >= 22` is advisory only; an `.npmrc` with `engine-strict=true` would enforce it.
- **I-3** `run-audit.log`: an untracked session log currently in the working tree; covered by the `*.log` ignore rule from G-1 so it is not committed by accident.

---

## Recommended order of work

1. **`Dockerfile`**: switch to `nginx:1.30-alpine`, `npm ci --ignore-scripts`, pin digests (N-1, D-1, D-2). Highest impact, a few lines.
2. **`nginx.conf`**: apply the proposed config (N-2 header part, N-3 … N-9).
3. **`astro.config.mjs`**: enable `security.csp` (N-2 meta part), then verify the build and the browser console.
4. **`package.json`**: add the `overrides`, regenerate the lockfile, confirm `npm audit` is clean (P-1). Enable Dependabot (P-2).
5. **`scripts/nuevo-post.mjs`**: `JSON.stringify` for the title and `flag: 'wx'` (S-1, S-2).
6. **`src/content.config.ts`**: tag/slug and `cover` validation (C-1, C-2); guard `localStorage.getItem` (C-3).
7. Repo hygiene and config clean-up (G-1, K-1, K-2).

## Method and limitations

- Static review of every file in scope; line numbers refer to commit `2921ba8`.
- Runtime verification performed on this machine: inspected the committed `dist/` output; `npm ls` and `npm audit` against the lockfile; a throwaway Astro 7.5.4 build to observe how raw HTML in Markdown is emitted; a throwaway install with the proposed `overrides` plus an svgo run to exercise the patched code path. All throwaway work was done outside the repository and removed afterwards.
- External facts checked on 2026-12-29: nginx.org security advisories, Docker Hub tag metadata, npm registry metadata, Astro documentation (Sätteri pipeline, `is:inline`, `set:html`, `security.csp`), and the installed Astro 7.5.4 source for CSP support.
- Not verified (outside this repository): how the container is actually run on the server (port bindings, user, restart policy, resource limits), the Cloudflare configuration (HSTS, TLS mode, caching rules), and the cron job that pulls and builds. If the container's port is published on anything other than loopback or the internal Docker network, the nginx findings carry more weight than rated here.
- The proposed `security.csp` configuration was checked against the installed version's schema and source but was **not** run against this project, since that would require modifying `astro.config.mjs`; confirm with a build and a browser check before deploying.
