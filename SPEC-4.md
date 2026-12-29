# SPEC-4 — Histórico cronológico sin tags en producción + tema claro por defecto

Cambios pedidos por Darwin (29-dic-26):

1. El blog público es un histórico cronológico puro: del post más reciente al más antiguo. Sin páginas de tags,
   sin filtros, sin links de tags.
   - Eliminar la ruta `/tags/[tag]/`.
   - Los chips de etiquetas se muestran como texto estático (`<span class="tag-chip">`), sin `href`, sin hover de
     enlace.
   - `tags` sigue en el frontmatter, en el schema (`content.config.ts`), en el RSS (`categories`) y en la API del
     editor (`GET /api/posts`): es clasificación interna para consultas futuras.
2. Tema claro por defecto siempre. El script de `<head>` ignora `prefers-color-scheme`: solo es oscuro si
   `localStorage['theme'] === 'dark'` (elección explícita de la persona con el botón). `theme-color` único en claro.

Criterios de aceptación:
- `npm run build` sin errores; `dist/` sin `tags/`; cero `href="/tags/` en el HTML.
- El HTML servido contiene `dataset.theme = stored === 'dark' ? 'dark' : 'light'` y ningún `prefers-color-scheme`.
- El toggle sigue funcionando y persiste la preferencia; con `localStorage` limpio (y un SO en oscuro) la página
  carga en claro.
## Fix de despliegue encontrado al verificar

`/data/site/current` conservaba la build de la imagen anterior tras `docker compose up` de una imagen nueva
(el entrypoint solo copiaba `build-initial` si no había `current`), así que el código nuevo no llegaba al sitio.
Ahora `server.py` dispara `publish.manager.trigger()` al arrancar (reconstruye con el código de la imagen + los
posts de `/data/posts` en ~8 s y hace el swap atómico), y `_prune_builds()` deja solo la build actual y 2
anteriores en `/data/site`.
