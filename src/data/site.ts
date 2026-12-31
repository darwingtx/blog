// El dominio visible se deriva del `site` de astro.config.mjs (import.meta.env.SITE),
// que a su vez viene de SITE_URL: así el dominio se define en un solo lugar.
const siteUrl = new URL(import.meta.env.SITE);

// Datos centrales del sitio para no repetir textos ni enlaces en cada página.
export const site = {
  name: siteUrl.host,
  author: 'Darwin Castaño',
  description:
    'Blog personal de Darwin Castaño: aprendizajes, experiencias, proyectos, tecnología, ciencia, historia y cualquier cosa que tenga en mente.',
  descriptionEn:
    "Darwin Castaño's personal blog: learnings, experiences, projects, technology, science, history and whatever else is on his mind.",
  url: siteUrl.origin,
  intro:
    'Escribo sobre mis aprendizajes, experiencias, proyectos, tecnología, ciencia, historia y cualquier cosa que tenga en mente.',
  introEn:
    'I write about my learnings, experiences, projects, technology, science, history and whatever else is on my mind.',
  links: {
    main: 'https://chewi.dev',
    github: 'https://github.com/darwingtx',
    linkedin: 'https://linkedin.com/in/darwincastao',
    email: 'dc162005@gmail.com',
  },
} as const;
