// El dominio visible se deriva del `site` de astro.config.mjs (import.meta.env.SITE),
// que a su vez viene de SITE_URL: así el dominio se define en un solo lugar.
const siteUrl = new URL(import.meta.env.SITE);

// Links shared by the footer, pages and the author card.
const links = {
  main: 'https://chewi.dev',
  github: 'https://github.com/darwingtx',
  linkedin: 'https://linkedin.com/in/darwincastao',
  instagram: 'https://www.instagram.com/chewi_dw/',
  email: 'dc162005@gmail.com',
} as const;

// Datos centrales del sitio para no repetir textos ni enlaces en cada página.
export const site = {
  name: siteUrl.host,
  author: {
    name: 'Darwin Castaño',
    photo: '/avatar-darwin.webp',
    photoAlt: {
      es: 'Foto de Darwin Castaño',
      en: 'Photo of Darwin Castaño',
    },
    bio: {
      es: 'Escribo sobre mis aprendizajes, experiencias, proyectos, tecnología, ciencia e historia.',
      en: 'I write about my learnings, experiences, projects, technology, science and history.',
    },
    links: [
      { label: { es: 'GitHub', en: 'GitHub' }, href: links.github },
      { label: { es: 'LinkedIn', en: 'LinkedIn' }, href: links.linkedin },
      { label: { es: 'Instagram', en: 'Instagram' }, href: links.instagram },
      { label: { es: 'chewi.dev', en: 'chewi.dev' }, href: links.main },
      { label: { es: 'Correo', en: 'Email' }, href: `mailto:${links.email}` },
    ],
  },
  description:
    'Blog personal de Darwin Castaño: aprendizajes, experiencias, proyectos, tecnología, ciencia, historia y cualquier cosa que tenga en mente.',
  descriptionEn:
    "Darwin Castaño's personal blog: learnings, experiences, projects, technology, science, history and whatever else is on his mind.",
  url: siteUrl.origin,
  intro:
    'Escribo sobre mis aprendizajes, experiencias, proyectos, tecnología, ciencia, historia y cualquier cosa que tenga en mente.',
  introEn:
    'I write about my learnings, experiences, projects, technology, science, history and whatever else is on my mind.',
  links,
} as const;
