import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

// Etiquetas y slugs: minúsculas, números y guiones (se usan como segmentos de URL).
const slugLike = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Colección de posts: archivos Markdown en src/content/blog con nombre YYYY-MM-DD-slug.md.
const blog = defineCollection({
  loader: glob({ base: './src/content/blog', pattern: '**/*.md' }),
  schema: z.object({
    title: z.string(),
    description: z.string().max(200),
    date: z.coerce.date(),
    updated: z.coerce.date().optional(),
    tags: z.array(z.string().regex(slugLike, 'Etiqueta inválida: minúsculas, sin espacios y separadas por guiones')).default([]),
    draft: z.boolean().default(false),
    lang: z.enum(['es', 'en']).default('es'),
    translationOf: z.string().regex(slugLike).optional(),
    cover: z.string().regex(/^\//, 'cover debe ser una ruta interna que empiece por /').optional(),
    // Se calcula en src/lib/posts.ts a partir del cuerpo (200 palabras por minuto).
    readingTime: z.number().optional(),
  }),
});

export const collections = { blog };
