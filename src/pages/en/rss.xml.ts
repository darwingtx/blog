import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { getPosts } from '../../lib/posts';
import { site } from '../../data/site';
import { postPath, rssLanguageByLang } from '../../lib/seo';

export async function GET(context: APIContext) {
  const posts = await getPosts('en');
  const origin = (context.site ?? new URL(site.url)).origin;
  const selfUrl = `${origin}/en/rss.xml`;

  return rss({
    title: site.name,
    description: site.descriptionEn,
    site: context.site ?? site.url,
    xmlns: { atom: 'http://www.w3.org/2005/Atom' },
    items: posts.map((post) => ({
      title: post.data.title,
      pubDate: post.data.date,
      description: post.data.description,
      link: postPath(post),
      categories: post.data.tags,
    })),
    customData: `<language>${rssLanguageByLang.en}</language><atom:link href="${selfUrl}" rel="self" type="application/rss+xml" />`,
  });
}
