import { getCollection, type CollectionEntry } from 'astro:content';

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

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function slugFromId(id: string): string {
  const slug = id.replace(/\.mdx?$/, '').replace(/^\d{4}-\d{2}-\d{2}-/, '');
  if (!SLUG_PATTERN.test(slug)) {
    throw new Error(`Slug inválido en el nombre de archivo "${id}": usa minúsculas, números y guiones.`);
  }
  return slug;
}

// En producción los borradores se excluyen por completo de la build.
export async function getPosts(): Promise<Post[]> {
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

export function formatDate(date: Date): string {
  return new Intl.DateTimeFormat('es-CO', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function formatShortDate(date: Date): string {
  return new Intl.DateTimeFormat('es-CO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}
