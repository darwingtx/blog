import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

// Dominio canónico del blog. SITE_URL permite sobrescribirlo en build.
const site = process.env.SITE_URL || 'https://blog.chewi.dev';

export default defineConfig({
  site,
  output: 'static',
  // CSS pequeño: se incrusta en el HTML para no bloquear el primer pintado.
  build: { inlineStylesheets: 'always' },
  // El sello de Hallmark debe conservarse en el CSS inline; sin minificar sigue siendo un archivo pequeño.
  vite: { build: { cssMinify: false } },
  // Bloques de código planos, sin resaltado arcoíris.
  markdown: { syntaxHighlight: false },
  integrations: [sitemap()],
});
