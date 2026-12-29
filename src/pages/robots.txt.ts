import type { APIContext } from 'astro';
import { site } from '../data/site';

export function GET(context: APIContext) {
  const base = (context.site ?? new URL(site.url)).href.replace(/\/$/, '');
  const body = `User-agent: *\nAllow: /\n\nSitemap: ${base}/sitemap-index.xml\n`;

  return new Response(body, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
