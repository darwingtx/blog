// El dominio visible se deriva del `site` de astro.config.mjs (import.meta.env.SITE),
// que a su vez viene de SITE_URL: así el dominio se define en un solo lugar.
const siteUrl = new URL(import.meta.env.SITE);

// Datos centrales del sitio para no repetir textos ni enlaces en cada página.
export const site = {
  name: siteUrl.host,
  author: 'Darwin Castaño',
  description:
    'Blog de Darwin Castaño sobre infraestructura, IA, LLMs en hardware común, ciberseguridad y homelab.',
  descriptionEn:
    'Blog by Darwin Castaño about infrastructure, AI, LLMs on commodity hardware, cybersecurity and homelab.',
  url: siteUrl.origin,
  intro:
    'Escribo sobre infraestructura, IA, LLMs en hardware común, ciberseguridad y lo que aprendo por el camino.',
  introEn:
    'I write about infrastructure, AI, LLMs on commodity hardware, cybersecurity and what I learn along the way.',
  links: {
    main: 'https://chewi.dev',
    github: 'https://github.com/darwingtx',
    linkedin: 'https://linkedin.com/in/darwincastao',
    email: 'dc162005@gmail.com',
  },
} as const;
