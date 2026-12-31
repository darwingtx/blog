import { site } from '../data/site';
import type { Lang } from './i18n';
import type { Post } from './posts';

export interface Alternate {
  hreflang: string;
  href: string;
}

export const localeByLang: Record<Lang, string> = {
  es: 'es_CO',
  en: 'en_US',
};

export const schemaLanguageByLang: Record<Lang, string> = {
  es: 'es-CO',
  en: 'en',
};

export const rssLanguageByLang: Record<Lang, string> = {
  es: 'es-CO',
  en: 'en-US',
};

export function absoluteUrl(path: string, base: string = site.url): string {
  return new URL(path, base).href;
}

export function postPath(post: Pick<Post, 'slug' | 'data'>): string {
  return post.data.lang === 'en' ? `/en/blog/${post.slug}/` : `/blog/${post.slug}/`;
}

function selfAlternates(lang: Lang, href: string): Alternate[] {
  return [
    { hreflang: lang, href },
    { hreflang: 'x-default', href },
  ];
}

const STATIC_PAIRS: Record<string, { es: string; en: string }> = {
  '/': { es: '/', en: '/en/' },
  '/en/': { es: '/', en: '/en/' },
  '/blog/': { es: '/blog/', en: '/en/blog/' },
  '/en/blog/': { es: '/blog/', en: '/en/blog/' },
  '/about/': { es: '/about/', en: '/en/about/' },
  '/en/about/': { es: '/about/', en: '/en/about/' },
};

export function pageAlternates(pathname: string, lang: Lang, base: string = site.url): Alternate[] {
  const path = pathname || '/';
  const pair = STATIC_PAIRS[path];
  if (pair) {
    return [
      { hreflang: 'es', href: absoluteUrl(pair.es, base) },
      { hreflang: 'en', href: absoluteUrl(pair.en, base) },
      { hreflang: 'x-default', href: absoluteUrl(pair.es, base) },
    ];
  }
  return selfAlternates(lang, absoluteUrl(path, base));
}

export function findTranslation(post: Post, posts: Post[]): Post | null {
  if (post.data.lang === 'en') {
    const sourceSlug = post.data.translationOf;
    if (!sourceSlug) return null;
    return posts.find((item) => item.data.lang === 'es' && item.slug === sourceSlug) ?? null;
  }
  return posts.find((item) => item.data.lang === 'en' && item.data.translationOf === post.slug) ?? null;
}

export function postAlternates(post: Post, posts: Post[], base: string = site.url): Alternate[] {
  const pair = findTranslation(post, posts);
  const self = absoluteUrl(postPath(post), base);
  if (!pair) return selfAlternates(post.data.lang, self);

  const esPost = post.data.lang === 'es' ? post : pair;
  const enPost = post.data.lang === 'en' ? post : pair;
  const esUrl = absoluteUrl(postPath(esPost), base);
  const enUrl = absoluteUrl(postPath(enPost), base);
  return [
    { hreflang: 'es', href: esUrl },
    { hreflang: 'en', href: enUrl },
    { hreflang: 'x-default', href: esUrl },
  ];
}

export function hasTranslationPair(alternates: Alternate[], lang: Lang): boolean {
  const other = lang === 'es' ? 'en' : 'es';
  return alternates.some((alt) => alt.hreflang === other);
}

function personJsonLd() {
  return {
    '@type': 'Person',
    name: site.author.name,
    url: site.links.main,
    sameAs: [site.links.github, site.links.linkedin],
  };
}

export function homeJsonLd(lang: Lang, canonical: string): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: site.name,
    url: canonical,
    description: lang === 'en' ? site.descriptionEn : site.description,
    inLanguage: schemaLanguageByLang[lang],
  };
}

export function postJsonLd(
  post: Post,
  translation: Post | null,
  canonical: string,
  image: string,
  wordCount: number,
): Record<string, unknown> {
  const lang = post.data.lang;
  const data: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.data.title,
    description: post.data.description,
    datePublished: post.data.date.toISOString(),
    dateModified: (post.data.updated ?? post.data.date).toISOString(),
    inLanguage: schemaLanguageByLang[lang],
    image,
    url: canonical,
    mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
    wordCount,
    author: personJsonLd(),
    publisher: personJsonLd(),
  };

  if (translation) {
    const translationUrl = absoluteUrl(postPath(translation));
    const relation = lang === 'en' ? 'translationOfWork' : 'isBasedOn';
    data[relation] = {
      '@type': 'BlogPosting',
      '@id': translationUrl,
      url: translationUrl,
      name: translation.data.title,
      inLanguage: schemaLanguageByLang[translation.data.lang],
    };
  }

  return data;
}

export function breadcrumbJsonLd(post: Post, canonical: string): Record<string, unknown> {
  const lang = post.data.lang;
  const homeUrl = absoluteUrl(lang === 'en' ? '/en/' : '/');
  const indexUrl = absoluteUrl(lang === 'en' ? '/en/blog/' : '/blog/');
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: lang === 'en' ? 'Home' : 'Inicio',
        item: homeUrl,
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: lang === 'en' ? 'Index' : 'Índice',
        item: indexUrl,
      },
      {
        '@type': 'ListItem',
        position: 3,
        name: post.data.title,
        item: canonical,
      },
    ],
  };
}

export function aboutJsonLd(lang: Lang, canonical: string): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'ProfilePage',
    url: canonical,
    inLanguage: schemaLanguageByLang[lang],
    name: lang === 'en' ? 'About me' : 'Sobre mí',
    mainEntity: {
      ...personJsonLd(),
      description: lang === 'en' ? site.descriptionEn : site.description,
    },
  };
}
