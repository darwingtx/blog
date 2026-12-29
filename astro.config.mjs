import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { satteri } from '@astrojs/markdown-satteri';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rehypeFigure } from './src/lib/rehype-figure.mjs';

// Dominio canónico del blog. SITE_URL permite sobrescribirlo en build.
const rawSite = process.env.SITE_URL || 'https://blog.chewi.dev';

// El build falla si SITE_URL no es un origen https:// válido.
let parsedSite;
try {
  parsedSite = new URL(rawSite);
} catch {
  throw new Error(`SITE_URL no es una URL válida: "${rawSite}"`);
}
if (parsedSite.protocol !== 'https:') {
  throw new Error(`SITE_URL debe usar https://: "${rawSite}"`);
}
if (parsedSite.username || parsedSite.password || parsedSite.pathname !== '/' || parsedSite.search || parsedSite.hash) {
  throw new Error(`SITE_URL debe ser un origen https:// sin ruta ni credenciales: "${rawSite}"`);
}
const site = parsedSite.origin;

// Parser mínimo del frontmatter (mismas reglas que el resto del proyecto).
function stripComment(value) {
  let quote = null;
  let escaped = false;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && quote === '"') {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '#' && (i === 0 || /\s/.test(value[i - 1]))) return value.slice(0, i).trim();
  }
  return value.trim();
}

function parseScalar(value) {
  const text = stripComment(String(value ?? '').trim());
  if (text.length >= 2 && text[0] === '"' && text[text.length - 1] === '"') {
    try {
      const parsed = JSON.parse(text);
      if (typeof parsed === 'string') return parsed;
    } catch {
      return text.slice(1, -1);
    }
  }
  if (text.length >= 2 && text[0] === "'" && text[text.length - 1] === "'") {
    return text.slice(1, -1).replace(/''/g, "'");
  }
  return text;
}

function parseBlogFrontmatter() {
  const dir = join(process.cwd(), 'src', 'content', 'blog');
  const posts = [];
  if (!existsSync(dir)) return posts;
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith('.md')) continue;
    const slug = name.replace(/\.md$/, '').replace(/^\d{4}-\d{2}-\d{2}-/, '');
    const raw = readFileSync(join(dir, name), 'utf8').replace(/\r\n?/g, '\n');
    const lines = raw.split('\n');
    if (lines[0]?.trim() !== '---') continue;
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
    if (end < 0) continue;
    const fields = {};
    for (const line of lines.slice(1, end)) {
      const match = /^([A-Za-z0-9_-]+):(?:\s*(.*))?$/.exec(line);
      if (!match) continue;
      fields[match[1]] = parseScalar(match[2] || '');
    }
    const lang = fields.lang === 'en' ? 'en' : 'es';
    const draft = /^(true|yes|1|on)$/i.test(String(fields.draft || '').trim());
    if (draft) continue;
    const toIso = (value) => {
      if (!value) return null;
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? null : date.toISOString();
    };
    posts.push({
      slug,
      lang,
      translationOf: fields.translationOf || '',
      lastmod: toIso(fields.updated) || toIso(fields.date),
    });
  }
  return posts;
}

function sitemapLinksFor(post, posts) {
  const other = post.lang === 'es'
    ? posts.find((item) => item.lang === 'en' && item.translationOf === post.slug)
    : posts.find((item) => item.lang === 'es' && item.slug === post.translationOf);
  if (!other) {
    const self = post.lang === 'es' ? `/blog/${post.slug}/` : `/en/blog/${post.slug}/`;
    return [
      { url: self, lang: post.lang },
      { url: self, lang: 'x-default' },
    ];
  }
  const esPost = post.lang === 'es' ? post : other;
  const enPost = post.lang === 'en' ? post : other;
  const esUrl = `/blog/${esPost.slug}/`;
  const enUrl = `/en/blog/${enPost.slug}/`;
  return [
    { url: esUrl, lang: 'es' },
    { url: enUrl, lang: 'en' },
    { url: esUrl, lang: 'x-default' },
  ];
}

const STATIC_PAIRS = {
  '/': '/en/',
  '/en/': '/',
  '/blog/': '/en/blog/',
  '/en/blog/': '/blog/',
  '/about/': '/en/about/',
  '/en/about/': '/about/',
};

export default defineConfig({
  site,
  output: 'static',
  // CSP: Astro calcula los hashes de scripts y estilos inline y emite la política en una <meta>.
  // Lo que una <meta> no puede llevar (frame-ancestors) va como cabecera en nginx.conf.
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
  // CSS pequeño: se incrusta en el HTML para no bloquear el primer pintado.
  build: { inlineStylesheets: 'always' },
  // El sello de Hallmark debe conservarse en el CSS inline; sin minificar sigue siendo un archivo pequeño.
  vite: { build: { cssMinify: false } },
  // Bloques de código planos, sin resaltado arcoíris. Sätteri es el procesador
  // por defecto de Astro 7 y sus hastPlugins cumplen el papel de rehypePlugins
  // sin instalar @astrojs/markdown-remark (dependencia de terceros).
  markdown: {
    syntaxHighlight: false,
    processor: satteri({ hastPlugins: [rehypeFigure] }),
  },
  integrations: [
    sitemap({
      serialize(item) {
        const posts = parseBlogFrontmatter();
        const pathname = new URL(item.url).pathname;
        const postMatch = /^(?:\/en)?\/blog\/([^/]+)\/$/.exec(pathname);
        if (postMatch) {
          const slug = postMatch[1];
          const isEn = pathname.startsWith('/en/');
          const post = posts.find((p) => p.slug === slug && p.lang === (isEn ? 'en' : 'es'));
          if (post) {
            return {
              ...item,
              lastmod: post.lastmod || undefined,
              links: sitemapLinksFor(post, posts),
            };
          }
        }
        const pair = STATIC_PAIRS[pathname];
        if (pair) {
          const esPath = pathname.startsWith('/en/') ? pair : pathname;
          const enPath = pathname.startsWith('/en/') ? pathname : pair;
          return {
            ...item,
            links: [
              { url: esPath, lang: 'es' },
              { url: enPath, lang: 'en' },
              { url: esPath, lang: 'x-default' },
            ],
          };
        }
        const lang = pathname.startsWith('/en/') ? 'en' : 'es';
        return {
          ...item,
          links: [
            { url: pathname, lang },
            { url: pathname, lang: 'x-default' },
          ],
        };
      },
    }),
  ],
});
