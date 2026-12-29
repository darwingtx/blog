// Plugin HAST local (sin dependencias) para el procesador Sätteri de Astro 7.
// Equivale a un plugin rehype: convierte las imágenes Markdown con título en
// <figure class="prose-figure"><img><figcaption>…</figcaption></figure> y añade
// loading="lazy" decoding="async" al resto de imágenes.
export const rehypeFigure = {
  name: 'rehype-figure',
  element: {
    filter: ['img'],
    visit(node, ctx) {
      const properties = { ...(node.properties || {}) };
      if (!properties.loading) properties.loading = 'lazy';
      if (!properties.decoding) properties.decoding = 'async';

      let insideAnchor = false;
      let parent = ctx.parent(node);
      while (parent) {
        if (parent.type === 'element' && parent.tagName === 'a') {
          insideAnchor = true;
          break;
        }
        parent = ctx.parent(parent);
      }

      const title = properties.title;
      if (!insideAnchor && typeof title === 'string' && title.length > 0) {
        delete properties.title;
        const figure = {
          type: 'element',
          tagName: 'figure',
          properties: { className: ['prose-figure'] },
          children: [
            { ...node, properties },
            {
              type: 'element',
              tagName: 'figcaption',
              properties: {},
              children: [{ type: 'text', value: title }],
            },
          ],
        };
        const parent = ctx.parent(node);
        if (
          parent &&
          parent.type === 'element' &&
          parent.tagName === 'p' &&
          parent.children.length === 1 &&
          ctx.indexOf(node) === 0
        ) {
          ctx.replaceNode(parent, figure);
        } else {
          ctx.replaceNode(node, figure);
        }
      } else {
        ctx.setField(node, 'properties', properties);
      }
    },
  },
};

export default rehypeFigure;
