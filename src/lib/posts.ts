import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { getCollection, type CollectionEntry } from 'astro:content';
import type { Lang } from './i18n';

export type Post = CollectionEntry<'blog'> & {
  slug: string;
  readingTime: number;
};

// Cuenta palabras del Markdown ignorando bloques de código y signos de formato.
function calculateReadingTime(body: string): number {
  const text = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = text ? text.split(' ').length : 0;
  return Math.max(1, Math.ceil(words / 200));
}

// Aproxima el recuento de palabras del cuerpo renderizado a partir del Markdown.
export function countWords(body: string): number {
  const text = body
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_>#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.split(' ').length : 0;
}

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function slugFromId(id: string): string {
  const slug = id.replace(/\.mdx?$/, '').replace(/^\d{4}-\d{2}-\d{2}-/, '');
  if (!SLUG_PATTERN.test(slug)) {
    throw new Error(`Slug inválido en el nombre de archivo "${id}": usa minúsculas, números y guiones.`);
  }
  return slug;
}

// En producción los borradores se excluyen por completo de la build.
export async function getAllPosts(): Promise<Post[]> {
  const entries = await getCollection('blog', ({ data }) => {
    return !import.meta.env.PROD || !data.draft;
  });

  return entries
    .map((entry) => ({
      ...entry,
      slug: slugFromId(entry.id),
      readingTime: calculateReadingTime(entry.body ?? ''),
    }))
    .sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}

export async function getPosts(lang: Lang = 'es'): Promise<Post[]> {
  const posts = await getAllPosts();
  return posts.filter((post) => post.data.lang === lang);
}

// Mapea una portada SVG con PNG rasterizado en public/og/ a su og:image.
export function ogImageFor(post: Pick<Post, 'data'>): string {
  const cover = post.data.cover;
  if (cover) {
    const match = /^\/covers\/([^/]+)\.svg$/.exec(cover);
    if (match && existsSync(join(process.cwd(), 'public', 'og', `${match[1]}.png`))) {
      return `/og/${match[1]}.png`;
    }
  }
  return '/og.png';
}

export function formatDate(date: Date, lang: Lang = 'es'): string {
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'es-CO', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function formatShortDate(date: Date, lang: Lang = 'es'): string {
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'es-CO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}
