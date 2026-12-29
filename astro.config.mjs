import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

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
  // Bloques de código planos, sin resaltado arcoíris.
  markdown: { syntaxHighlight: false },
  integrations: [sitemap()],
});
