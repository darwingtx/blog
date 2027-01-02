'use strict';

(function () {
  // --- render Markdown seguro para la vista previa -------------------------

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeUrl(raw) {
    const url = String(raw == null ? '' : raw).trim();
    if (!url) return null;
    if (/[\u0000-\u001f\u007f\s]/.test(url)) return null;
    if (/^https?:\/\//i.test(url)) return url;
    if (/^mailto:/i.test(url)) return url;
    if (url.startsWith('#')) return url;
    if (/^\/(?![/\\])/.test(url)) return url;
    return null;
  }

  function parseDestination(raw) {
    const text = String(raw == null ? '' : raw).trim();
    if (!text) return null;
    const match = /^(\S+)(?:\s+(?:"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)'|\(([^)]*)\)))?\s*$/.exec(text);
    if (!match) return null;
    const url = match[1].replace(/\\([\\`*_{}\[\]()#+\-.!~])/g, '$1');
    let title = '';
    if (match[2] !== undefined) title = match[2];
    else if (match[3] !== undefined) title = match[3];
    else if (match[4] !== undefined) title = match[4];
    title = title.replace(/\\(["'\\])/g, '$1');
    return { url, title };
  }

  function parseLinkOrImage(text, bracketIndex) {
    let depth = 0;
    let close = -1;
    for (let j = bracketIndex; j < text.length; j++) {
      const c = text[j];
      if (c === '\\') {
        j++;
        continue;
      }
      if (c === '[') depth++;
      else if (c === ']') {
        depth--;
        if (depth === 0) {
          close = j;
          break;
        }
      }
    }
    if (close === -1 || text[close + 1] !== '(') return null;
    let parenDepth = 0;
    let parenClose = -1;
    for (let j = close + 1; j < text.length; j++) {
      const c = text[j];
      if (c === '\\') {
        j++;
        continue;
      }
      if (c === '(') parenDepth++;
      else if (c === ')') {
        parenDepth--;
        if (parenDepth === 0) {
          parenClose = j;
          break;
        }
      }
    }
    if (parenClose === -1) return null;
    const label = text.slice(bracketIndex + 1, close);
    const dest = parseDestination(text.slice(close + 2, parenClose));
    if (!dest) return null;
    return { label, url: dest.url, title: dest.title, end: parenClose + 1 };
  }

  function renderInline(text) {
    const source = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/\n/g, ' ');
    const special = new Set(['\\', '`', '!', '[', ']', '*', '~']);
    let out = '';
    let i = 0;
    while (i < source.length) {
      const ch = source[i];

      if (ch === '\\' && i + 1 < source.length && /[\\`*_{}\[\]()#+\-.!~>]/.test(source[i + 1])) {
        out += escapeHtml(source[i + 1]);
        i += 2;
        continue;
      }

      if (ch === '`') {
        let tickCount = 1;
        while (source[i + tickCount] === '`') tickCount++;
        const ticks = '`'.repeat(tickCount);
        const end = source.indexOf(ticks, i + tickCount);
        if (end !== -1) {
          let code = source.slice(i + tickCount, end);
          if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && /[^ ]/.test(code)) {
            code = code.slice(1, -1);
          }
          out += `<code>${escapeHtml(code)}</code>`;
          i = end + tickCount;
          continue;
        }
        out += '`';
        i++;
        continue;
      }

      if (ch === '!' && source[i + 1] === '[') {
        const parsed = parseLinkOrImage(source, i + 1);
        if (parsed) {
          const safe = sanitizeUrl(parsed.url);
          if (!safe) {
            out += escapeHtml(parsed.label);
          } else {
            const src = escapeHtml(safe);
            const alt = escapeHtml(parsed.label);
            if (parsed.title) {
              out += `<figure class="prose-figure"><img src="${src}" alt="${alt}" loading="lazy" decoding="async"><figcaption>${escapeHtml(parsed.title)}</figcaption></figure>`;
            } else {
              out += `<img src="${src}" alt="${alt}" loading="lazy" decoding="async">`;
            }
          }
          i = parsed.end;
          continue;
        }
        out += '!';
        i++;
        continue;
      }

      if (ch === '[') {
        const parsed = parseLinkOrImage(source, i);
        if (parsed) {
          const safe = sanitizeUrl(parsed.url);
          if (!safe) {
            out += escapeHtml(parsed.label);
          } else {
            const titleAttr = parsed.title ? ` title="${escapeHtml(parsed.title)}"` : '';
            out += `<a href="${escapeHtml(safe)}"${titleAttr}>${renderInline(parsed.label)}</a>`;
          }
          i = parsed.end;
          continue;
        }
        out += '[';
        i++;
        continue;
      }

      if (ch === '*' && source[i + 1] === '*') {
        const end = source.indexOf('**', i + 2);
        if (end !== -1 && end > i + 2) {
          out += `<strong>${renderInline(source.slice(i + 2, end))}</strong>`;
          i = end + 2;
          continue;
        }
        out += '*';
        i++;
        continue;
      }

      if (ch === '~' && source[i + 1] === '~') {
        const end = source.indexOf('~~', i + 2);
        if (end !== -1 && end > i + 2) {
          out += `<del>${renderInline(source.slice(i + 2, end))}</del>`;
          i = end + 2;
          continue;
        }
        out += '~';
        i++;
        continue;
      }

      if (ch === '*') {
        let end = -1;
        for (let j = i + 1; j < source.length; j++) {
          if (source[j] === '\\') {
            j++;
            continue;
          }
          if (source[j] === '*' && source[j + 1] !== '*' && source[j - 1] !== '*') {
            end = j;
            break;
          }
        }
        if (end !== -1 && end > i + 1) {
          out += `<em>${renderInline(source.slice(i + 1, end))}</em>`;
          i = end + 1;
          continue;
        }
        out += '*';
        i++;
        continue;
      }

      let next = i + 1;
      while (next < source.length && !special.has(source[next])) next++;
      out += escapeHtml(source.slice(i, next));
      i = next;
    }
    return out;
  }

  function matchListLine(line) {
    const match = /^([ \t]*)([-*+]|\d+\.)[ \t]+(.*)$/.exec(line);
    if (!match) return null;
    const indent = match[1].replace(/\t/g, '    ').length;
    return {
      indent,
      ordered: /^\d+\.$/.test(match[2]),
      content: match[3],
    };
  }

  function leadingIndent(line) {
    const match = /^[ \t]*/.exec(line);
    return (match ? match[0] : '').replace(/\t/g, '    ').length;
  }

  function isBlockStart(line) {
    if (!line) return true;
    if (/^ {0,3}```/.test(line)) return true;
    if (/^ {0,3}#{1,4}[ \t]+/.test(line)) return true;
    if (/^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line)) return true;
    if (/^ {0,3}>/.test(line)) return true;
    const list = matchListLine(line);
    if (list && list.indent <= 3) return true;
    return false;
  }

  function parseList(lines, start) {
    const first = matchListLine(lines[start]);
    if (!first) return { html: '', next: start };
    const baseIndent = first.indent;
    const ordered = first.ordered;
    let i = start;
    let html = ordered ? '<ol>' : '<ul>';
    while (i < lines.length) {
      const marker = matchListLine(lines[i]);
      if (!marker || marker.indent !== baseIndent || marker.ordered !== ordered) break;
      const contentParts = [marker.content];
      const nestedBlocks = [];
      i++;
      while (i < lines.length) {
        const line = lines[i];
        if (/^[ \t]*$/.test(line)) {
          let j = i + 1;
          while (j < lines.length && /^[ \t]*$/.test(lines[j])) j++;
          if (j < lines.length) {
            const nextMarker = matchListLine(lines[j]);
            const nextIndent = leadingIndent(lines[j]);
            if (nextMarker && nextMarker.indent === baseIndent && nextMarker.ordered === ordered) {
              i = j;
              break;
            }
            if (nextIndent > baseIndent) {
              i = j;
              continue;
            }
          }
          break;
        }
        const nestedMarker = matchListLine(line);
        const lineIndent = leadingIndent(line);
        if (nestedMarker && nestedMarker.indent > baseIndent) {
          const nested = parseList(lines, i);
          if (nested.html) {
            nestedBlocks.push(nested.html);
            i = nested.next;
            continue;
          }
        }
        if (lineIndent > baseIndent) {
          contentParts.push(line.trim());
          i++;
          continue;
        }
        break;
      }
      let itemHtml = renderInline(contentParts.join(' '));
      if (nestedBlocks.length) itemHtml += nestedBlocks.join('');
      html += `<li>${itemHtml}</li>`;
    }
    html += ordered ? '</ol>' : '</ul>';
    return { html, next: i };
  }

  function standaloneImageTitle(paragraphText) {
    const trimmed = String(paragraphText || '').trim();
    if (!trimmed.startsWith('![')) return null;
    const parsed = parseLinkOrImage(trimmed, 1);
    if (!parsed || parsed.end !== trimmed.length || !parsed.title) return null;
    const safe = sanitizeUrl(parsed.url);
    if (!safe) return null;
    return { label: parsed.label, title: parsed.title, safe };
  }

  function renderBlocks(lines) {
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (/^[ \t]*$/.test(line)) {
        i++;
        continue;
      }

      const fence = /^ {0,3}```(.*)$/.exec(line);
      if (fence) {
        const info = fence[1].trim();
        const lang = info ? info.split(/\s+/)[0] : '';
        i++;
        const codeLines = [];
        while (i < lines.length && !/^ {0,3}```[ \t]*$/.test(lines[i])) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        const cls = lang ? ` class="language-${escapeHtml(lang)}"` : '';
        out.push(`<pre><code${cls}>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        continue;
      }

      const heading = /^ {0,3}(#{1,4})[ \t]+(.*)$/.exec(line);
      if (heading) {
        const level = heading[1].length;
        const content = heading[2].replace(/[ \t]+#+[ \t]*$/, '').trim();
        out.push(`<h${level}>${renderInline(content)}</h${level}>`);
        i++;
        continue;
      }

      if (/^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line)) {
        out.push('<hr>');
        i++;
        continue;
      }

      if (/^ {0,3}>/.test(line)) {
        const quoteLines = [];
        while (i < lines.length) {
          const quote = /^ {0,3}>[ \t]?(.*)$/.exec(lines[i]);
          if (quote) {
            quoteLines.push(quote[1]);
            i++;
            continue;
          }
          if (/^[ \t]*$/.test(lines[i]) && i + 1 < lines.length && /^ {0,3}>/.test(lines[i + 1])) {
            quoteLines.push('');
            i++;
            continue;
          }
          break;
        }
        out.push(`<blockquote>${renderBlocks(quoteLines)}</blockquote>`);
        continue;
      }

      const list = matchListLine(line);
      if (list) {
        const parsedList = parseList(lines, i);
        if (parsedList.html) {
          out.push(parsedList.html);
          i = parsedList.next;
          continue;
        }
      }

      const paragraphStart = i;
      while (i < lines.length && !/^[ \t]*$/.test(lines[i])) {
        if (i > paragraphStart && isBlockStart(lines[i])) break;
        i++;
      }
      const paragraphText = lines.slice(paragraphStart, i).map((part) => part.trim()).join('\n');
      const standalone = standaloneImageTitle(paragraphText);
      if (standalone) {
        out.push(
          `<figure class="prose-figure"><img src="${escapeHtml(standalone.safe)}" alt="${escapeHtml(standalone.label)}" loading="lazy" decoding="async"><figcaption>${escapeHtml(standalone.title)}</figcaption></figure>`
        );
      } else {
        out.push(`<p>${renderInline(paragraphText)}</p>`);
      }
    }
    return out.join('');
  }

  function renderMarkdown(source) {
    const normalized = String(source == null ? '' : source).replace(/\r\n?/g, '\n');
    return renderBlocks(normalized.split('\n'));
  }

  function calculateReadingTime(body) {
    const text = String(body == null ? '' : body)
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`[^`]*`/g, ' ')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const words = text ? text.split(' ').length : 0;
    return Math.max(1, Math.ceil(words / 200));
  }

  function formatPreviewDate(dateValue, lang) {
    const raw = String(dateValue == null ? '' : dateValue).trim();
    if (!raw) return '';
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
    const date = match
      ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
      : new Date(raw);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'es-CO', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(date);
  }

  function normalizeTag(tag) {
    return String(tag)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  const POST_STATES = ['borrador', 'publicado', 'cambios_sin_publicar', 'programado'];

  function normalizePostState(value) {
    return POST_STATES.includes(value) ? value : '';
  }

  function formatLocalDate(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('es-CO');
  }

  function formatLocalDateTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('es-CO');
  }

  function postStateBadgeText(stateKey, publishedAt, scheduledFor) {
    switch (stateKey) {
      case 'borrador':
        return 'Borrador';
      case 'publicado': {
        const dateText = formatLocalDate(publishedAt);
        return dateText ? `Publicado · ${dateText}` : 'Publicado';
      }
      case 'cambios_sin_publicar':
        return 'Cambios sin publicar';
      case 'programado': {
        const dateText = formatLocalDateTime(scheduledFor);
        return dateText ? `Programado · ${dateText}` : 'Programado';
      }
      default:
        return '';
    }
  }

  function postStateShortText(stateKey) {
    switch (stateKey) {
      case 'borrador':
        return 'Borrador';
      case 'publicado':
        return 'Publicado';
      case 'cambios_sin_publicar':
        return 'Cambios sin publicar';
      case 'programado':
        return 'Programado';
      default:
        return '';
    }
  }

  function renderPreviewHtml(data) {
    const title = String(data.title || '').trim();
    const body = String(data.body || '');
    const lang = data.lang === 'en' ? 'en' : 'es';
    const dateText = formatPreviewDate(data.date, lang);
    const readingTime = calculateReadingTime(body);
    const readingLabel = lang === 'en' ? 'min read' : 'min de lectura';
    const metaParts = [];
    if (dateText) metaParts.push(dateText);
    metaParts.push(`${readingTime} ${readingLabel}`);
    const coverRaw = String(data.cover || '').trim();
    const cover = coverRaw ? sanitizeUrl(coverRaw) : null;
    const previewState =
      typeof data.state === 'string'
        ? normalizePostState(data.state)
        : data.state === undefined && data.draft
          ? 'borrador'
          : '';

    let html = '';
    if (previewState === 'borrador') {
      html += '<div class="pv-draft pv-state-borrador">Borrador · no visible en el sitio</div>';
    } else if (previewState === 'cambios_sin_publicar') {
      html +=
        '<div class="pv-draft pv-state-cambios_sin_publicar">Cambios sin publicar · el sitio muestra la versión publicada</div>';
    } else if (previewState === 'programado') {
      const when = formatLocalDateTime(data.scheduled_for || data.scheduledFor || '');
      const text = when ? `Programado · se publicará ${when}` : 'Programado';
      html += `<div class="pv-draft pv-state-programado">${escapeHtml(text)}</div>`;
    }
    html += '<header class="pv-header">';
    if (title) {
      html += `<h1 class="pv-title">${escapeHtml(title)}</h1>`;
    } else {
      html += '<h1 class="pv-title pv-placeholder">Título del post</h1>';
    }
    html += `<p class="pv-meta">${escapeHtml(metaParts.join(' · '))}</p>`;
    html += '</header>';
    if (cover) {
      html += `<img class="pv-cover" src="${escapeHtml(cover)}" alt="" width="1200" height="630" loading="lazy" decoding="async">`;
    }
    html += '<div class="preview-prose">';
    if (!body.trim()) {
      html += '<p class="pv-placeholder">Escribe el contenido…</p>';
    } else {
      html += renderMarkdown(body);
    }
    html += '</div>';
    return html;
  }

  if (typeof globalThis !== 'undefined') {
    globalThis.__previewRender = {
      renderMarkdown,
      renderPreviewHtml,
      escapeHtml,
      sanitizeUrl,
      calculateReadingTime,
      formatPreviewDate,
      formatLocalDate,
      formatLocalDateTime,
      normalizePostState,
    };
  }

  if (typeof document === 'undefined') return;

  const $ = (id) => document.getElementById(id);

  const loginView = $('login-view');
  const editorView = $('editor-view');
  const loginForm = $('login-form');
  const passwordInput = $('password');
  const loginError = $('login-error');
  const sessionStatus = $('session-status');
  const logoutBtn = $('logout-btn');

  const postList = $('post-list');
  const newPostBtn = $('new-post-btn');
  const postForm = $('post-form');
  const titleInput = $('f-title');
  const slugInput = $('f-slug');
  const dateInput = $('f-date');
  const langInput = $('f-lang');
  const translationOfInput = $('f-translationof');
  const translationOfList = $('translationof-list');
  const descriptionInput = $('f-description');
  const coverInput = $('f-cover');
  const uploadsList = $('uploads-list');
  const coverFileInput = $('f-cover-file');
  const coverUploadBtn = $('f-cover-upload');
  const coverClearBtn = $('f-cover-clear');
  const coverPreview = $('f-cover-preview');
  const tagsInput = $('f-tags');
  const draftInput = $('f-draft');
  const bodyInput = $('f-body');
  const mdToolbar = $('md-toolbar');
  const previewEl = $('preview');
  const tabBtnPost = $('tab-btn-post');
  const tabBtnResearch = $('tab-btn-research');
  const tabBtnZettel = $('tab-btn-zettel');
  const panelPost = $('panel-post');
  const panelResearch = $('panel-research');
  const panelZettel = $('panel-zettel');
  const researchLocked = $('research-locked');
  const researchFields = $('research-fields');
  const notesInput = $('r-notes');
  const notesToolbar = $('r-md-toolbar');
  const notesSaveBtn = $('r-save-btn');
  const notesStatus = $('r-notes-status');
  const rLinkedZettels = $('r-linked-zettels');
  const zNewBtn = $('z-new-btn');
  const zSearch = $('z-search');
  const zList = $('z-list');
  const zEmpty = $('z-empty');
  const zettelForm = $('zettel-form');
  const zTitleInput = $('z-title');
  const zBodyInput = $('z-body');
  const zToolbar = $('z-md-toolbar');
  const zSaveBtn = $('z-save-btn');
  const zStatus = $('z-status');
  const zDeleteBtn = $('z-delete-btn');
  const zLinksBlock = $('z-links');
  const zBacklinksBlock = $('z-backlinks');
  const zPostsBlock = $('z-posts');
  const sourceForm = $('source-form');
  const sourceTitleInput = $('s-title');
  const sourceUrlInput = $('s-url');
  const sourceKindSelect = $('s-kind');
  const sourceAuthorsInput = $('s-authors');
  const sourceYearInput = $('s-year');
  const sourceStatusSelect = $('s-status');
  const sourceQuoteInput = $('s-quote');
  const sourceAnnotationInput = $('s-annotation');
  const sourceSubmitBtn = $('source-submit');
  const sourceCancelBtn = $('source-cancel');
  const sourceError = $('source-error');
  const sourcesList = $('sources-list');
  const sourcesCount = $('sources-count');
  const sourcesFilters = $('sources-filters');
  const openImageBtn = $('open-image-btn');
  const imagePanel = $('image-panel');
  const imageFileInput = $('f-image-file');
  const imageUrlInput = $('f-image-url');
  const imageAltInput = $('f-image-alt');
  const imageCaptionInput = $('f-image-caption');
  const insertImageBtn = $('insert-image-btn');
  const cancelImageBtn = $('cancel-image-btn');
  const saveBtn = $('save-btn');
  const publishBtn = $('publish-btn');
  const deleteBtn = $('delete-btn');
  const postStateBadge = $('post-state-badge');
  const formNote = $('form-note');
  const scheduleInput = $('f-schedule');
  const scheduleBtn = $('schedule-btn');
  const unscheduleBtn = $('unschedule-btn');
  const formSpinner = $('form-spinner');
  const formMsg = $('form-msg');
  const stateSpinner = $('state-spinner');
  const stateLine = $('state-line');
  const deployLine = $('deploy-line');

  const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
  const COVER_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
  const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'];
  const POLL_INTERVAL_MS = 2000;
  const POLL_MAX_ATTEMPTS = 90;
  const POLL_UNCHANGED_MS = 15000;
  const RESEARCH_SAVE_DEBOUNCE_MS = 1200;
  const ZETTEL_SAVE_DEBOUNCE_MS = 1200;
  const ZETTEL_SEARCH_DEBOUNCE_MS = 250;
  const RESEARCH_KINDS = {
    web: 'Página web',
    paper: 'Paper',
    libro: 'Libro',
    video: 'Video',
    repo: 'Repositorio',
    otro: 'Otro',
  };
  const RESEARCH_STATUSES = {
    por_leer: 'Por leer',
    leyendo: 'Leyendo',
    usado: 'Usado',
    descartado: 'Descartado',
  };
  const RESEARCH_STATUS_ORDER = ['por_leer', 'leyendo', 'usado', 'descartado'];

  const state = {
    posts: [],
    currentSlug: null,
    extraLines: [],
    slugTouched: false,
    dirty: false,
    researchDirty: false,
    activeTab: 'post',
    pollTimer: null,
    pollAttempts: 0,
    pollGeneration: 0,
    lastStatus: null,
    saving: false,
    previewTimer: null,
    postState: '',
    publishedAt: null,
    scheduledFor: null,
    zettelId: null,
    zettels: [],
    zettelDirty: false,
    zettelsLoaded: false,
    zettelSearch: '',
    zettelData: null,
    zettelSaving: false,
    zettelQueued: false,
    zettelSavePromise: null,
    zettelDebounceTimer: null,
    zettelLoadToken: 0,
    zettelVersion: 0,
    zettelEditorToken: 0,
    zettelSearchTimer: null,
  };

  const researchState = {
    slug: null,
    sources: [],
    editingId: null,
    filter: 'all',
    locked: true,
    version: 0,
    saving: false,
    queued: false,
    savePromise: null,
    debounceTimer: null,
    loadToken: 0,
    nextTempId: -1,
    linkedZettels: [],
  };

  function pad(num) {
    return String(num).padStart(2, '0');
  }

  function todayISO() {
    const now = new Date();
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }

  function timeNow() {
    const now = new Date();
    return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  }

  function formatTime(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function toLocalDatetimeInput(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function renderPostStateBadge() {
    if (!postStateBadge) return;
    const stateKey = normalizePostState(state.postState);
    if (!state.currentSlug || !stateKey) {
      postStateBadge.hidden = true;
      postStateBadge.textContent = '';
      postStateBadge.className = 'state-badge';
      return;
    }
    postStateBadge.className = `state-badge state-${stateKey}`;
    postStateBadge.textContent = postStateBadgeText(
      stateKey,
      state.publishedAt,
      state.scheduledFor
    );
    postStateBadge.hidden = false;
  }

  function updateScheduleControls() {
    if (unscheduleBtn) {
      unscheduleBtn.hidden = !state.scheduledFor;
    }
  }

  function updatePublishNote() {
    if (!formNote) return;
    const count = state.posts.filter(
      (post) =>
        post &&
        post.slug !== state.currentSlug &&
        post.state === 'cambios_sin_publicar'
    ).length;
    if (count > 0) {
      formNote.textContent = `Otros ${count} posts tienen cambios sin publicar`;
      formNote.hidden = false;
    } else {
      formNote.textContent = '';
      formNote.hidden = true;
    }
  }

  function setCurrentPostMeta(meta) {
    const data = meta && typeof meta === 'object' ? meta : null;
    state.postState = data ? normalizePostState(data.state) : '';
    state.publishedAt = data && data.published_at ? data.published_at : null;
    state.scheduledFor = data && data.scheduled_for ? data.scheduled_for : null;
    renderPostStateBadge();
    updateScheduleControls();
    updatePublishNote();
    renderPreviewNow();
  }

  function syncCurrentMetaFromList() {
    if (!state.currentSlug) {
      setCurrentPostMeta(null);
      return;
    }
    const post = state.posts.find((item) => item.slug === state.currentSlug);
    if (post) {
      setCurrentPostMeta(post);
      return;
    }
    renderPostStateBadge();
    updateScheduleControls();
    updatePublishNote();
  }

  function slugify(text) {
    return String(text)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
  }

  function setSpinner(element, active) {
    if (!element) return;
    element.classList.toggle('is-active', Boolean(active));
  }

  function setMessage(text, isError, isBusy) {
    formMsg.textContent = text || '';
    formMsg.classList.toggle('error', Boolean(isError));
    formMsg.classList.toggle('building', Boolean(isBusy));
    setSpinner(formSpinner, Boolean(isBusy));
  }

  function setDirty(value) {
    state.dirty = value;
  }

  function updateDeleteButton() {
    deleteBtn.disabled = !state.currentSlug;
  }

  function syncTranslationField() {
    const isEn = langInput.value === 'en';
    translationOfInput.disabled = !isEn;
    if (!isEn) {
      translationOfInput.value = '';
    }
  }

  function renderTranslationOptions() {
    if (!translationOfList) return;
    translationOfList.textContent = '';
    for (const post of state.posts) {
      if ((post.lang || 'es') !== 'es') continue;
      const option = document.createElement('option');
      option.value = post.slug;
      option.label = post.title || post.slug;
      translationOfList.appendChild(option);
    }
  }

  function showLogin(message) {
    stopPolling();
    setMessage('');
    stateLine.classList.remove('building');
    setSpinner(stateSpinner, false);
    loginView.hidden = false;
    editorView.hidden = true;
    logoutBtn.hidden = true;
    sessionStatus.textContent = 'Sin sesión';
    loginError.hidden = !message;
    loginError.textContent = message || '';
    passwordInput.value = '';
    passwordInput.focus();
  }

  async function showEditor() {
    loginView.hidden = true;
    editorView.hidden = false;
    logoutBtn.hidden = false;
    sessionStatus.textContent = 'Sesión activa';
    loginError.hidden = true;
    renderPreviewNow();
  }

  function apiFetch(path, options) {
    const opts = Object.assign({ credentials: 'same-origin' }, options || {});
    return fetch(path, opts).then(async (response) => {
      let data = null;
      try {
        data = await response.json();
      } catch (err) {
        data = null;
      }
      return { ok: response.ok, status: response.status, data, headers: response.headers };
    });
  }

  async function apiJson(path, options) {
    const opts = Object.assign({}, options || {});
    opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    if (opts.body && typeof opts.body !== 'string') {
      opts.body = JSON.stringify(opts.body);
    }
    const result = await apiFetch(path, opts);
    if (result.status === 401 && path !== '/api/login') {
      showLogin('La sesión caducó. Vuelve a entrar.');
      throw new Error('no autorizado');
    }
    return result;
  }

  // --- imágenes / portada --------------------------------------------------

  function validateImageFile(file, allowedTypes, kind) {
    if (!file) return 'Elige una imagen.';
    if (!allowedTypes.includes(file.type)) {
      if (kind === 'portada') {
        return 'Formato no permitido para la portada. Usa PNG, JPG o WebP.';
      }
      return 'Formato de imagen no permitido. Usa PNG, JPG, WebP, GIF o SVG.';
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return 'La imagen supera el máximo de 5 MB.';
    }
    if (file.size === 0) {
      return 'El archivo está vacío.';
    }
    return '';
  }

  async function uploadImageFile(file) {
    const params = new URLSearchParams({ name: file.name || 'image' });
    let result;
    try {
      result = await apiFetch(`/api/upload?${params.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': file.type },
        body: file,
      });
    } catch (err) {
      setMessage('Error de red al subir la imagen.', true);
      return null;
    }
    if (result.status === 401) {
      showLogin('La sesión caducó. Vuelve a entrar.');
      return null;
    }
    if (!result.ok) {
      setMessage((result.data && result.data.error) || 'No se pudo subir la imagen.', true);
      return null;
    }
    return result.data;
  }

  async function loadUploads() {
    if (!uploadsList) return;
    try {
      const result = await apiJson('/api/uploads');
      if (!result.ok) return;
      const items = Array.isArray(result.data) ? result.data : [];
      uploadsList.textContent = '';
      for (const item of items) {
        const option = document.createElement('option');
        option.value = item.url || `/uploads/${item.name}`;
        option.label = item.name || '';
        uploadsList.appendChild(option);
      }
    } catch (err) {
      // El datalist es solo una ayuda: si falla, el campo sigue siendo editable.
    }
  }

  function refreshCoverPreview() {
    if (!coverPreview) return;
    const url = coverInput.value.trim();
    if (url) {
      coverPreview.src = url;
      coverPreview.hidden = false;
    } else {
      coverPreview.hidden = true;
      coverPreview.removeAttribute('src');
    }
  }

  function renderPreviewNow() {
    if (!previewEl) return;
    if (state.previewTimer) {
      window.clearTimeout(state.previewTimer);
      state.previewTimer = null;
    }
    previewEl.innerHTML = renderPreviewHtml({
      title: titleInput.value,
      date: dateInput.value,
      lang: langInput.value === 'en' ? 'en' : 'es',
      tags: tagsInput.value.split(','),
      body: bodyInput.value,
      cover: coverInput.value,
      draft: draftInput.checked,
      state: state.postState || null,
      published_at: state.publishedAt,
      scheduled_for: state.scheduledFor,
    });
  }

  function schedulePreview() {
    if (state.previewTimer) {
      window.clearTimeout(state.previewTimer);
    }
    state.previewTimer = window.setTimeout(() => {
      state.previewTimer = null;
      renderPreviewNow();
    }, 150);
  }

  function resetImagePanel() {
    imagePanel.hidden = true;
    imageFileInput.value = '';
    imageUrlInput.value = '';
    imageAltInput.value = '';
    imageCaptionInput.value = '';
  }

  function insertParagraphMarkdown(markdown) {
    const value = bodyInput.value;
    const start = typeof bodyInput.selectionStart === 'number' ? bodyInput.selectionStart : value.length;
    const end = typeof bodyInput.selectionEnd === 'number' ? bodyInput.selectionEnd : start;
    let before = value.slice(0, start);
    let after = value.slice(end);
    if (before && !before.endsWith('\n')) before += '\n';
    if (before && !before.endsWith('\n\n')) before += '\n';
    if (after && !after.startsWith('\n')) after = '\n' + after;
    if (after && !after.startsWith('\n\n')) after = '\n' + after;
    if (!after) after = '\n';
    bodyInput.value = before + markdown + after;
    const cursor = before.length + markdown.length;
    bodyInput.selectionStart = cursor;
    bodyInput.selectionEnd = cursor;
    bodyInput.focus();
    setDirty(true);
    renderPreviewNow();
  }

  function insertImageMarkdown(markdown) {
    insertParagraphMarkdown(markdown);
  }

  // --- toolbar Markdown ----------------------------------------------------

  function getTextSelection(target) {
    const value = target.value;
    const start = typeof target.selectionStart === 'number' ? target.selectionStart : value.length;
    const end = typeof target.selectionEnd === 'number' ? target.selectionEnd : start;
    return { value, start, end, selected: value.slice(start, end) };
  }

  function applyTextReplacement(target, start, end, inserted, relSelStart, relSelEnd) {
    const value = target.value;
    const relStart = typeof relSelStart === 'number' ? relSelStart : inserted.length;
    const relEnd = typeof relSelEnd === 'number' ? relSelEnd : relStart;
    target.value = value.slice(0, start) + inserted + value.slice(end);
    target.focus();
    target.setSelectionRange(start + relStart, start + relEnd);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function wrapInline(target, marker, placeholder) {
    const { start, end, selected } = getTextSelection(target);
    const content = selected || placeholder;
    const inserted = marker + content + marker;
    applyTextReplacement(target, start, end, inserted, marker.length, marker.length + content.length);
  }

  function applyHeading(target, level) {
    const marker = '#'.repeat(level) + ' ';
    const { value, start, end } = getTextSelection(target);
    const hasSelection = end > start;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    let effectiveEnd = end;
    if (hasSelection && value[end - 1] === '\n') effectiveEnd = end - 1;
    let lineEnd = value.indexOf('\n', effectiveEnd);
    if (lineEnd === -1) lineEnd = value.length;
    const block = value.slice(lineStart, lineEnd);
    if (!hasSelection && /^[ \t]*$/.test(block)) {
      const placeholder = 'texto';
      const inserted = marker + placeholder;
      applyTextReplacement(target, lineStart, lineEnd, inserted, marker.length, marker.length + placeholder.length);
      return;
    }
    const transformed = block
      .split('\n')
      .map((line) => marker + line.replace(/^[ \t]*#{1,6}[ \t]+/, ''))
      .join('\n');
    if (!hasSelection) {
      const offset = start - lineStart;
      const caret = Math.max(0, Math.min(transformed.length, offset + transformed.length - block.length));
      applyTextReplacement(target, lineStart, lineEnd, transformed, caret, caret);
    } else {
      applyTextReplacement(target, lineStart, lineEnd, transformed, 0, transformed.length);
    }
  }

  function applyLinePrefix(target, prefixForIndex, placeholder) {
    const { value, start, end } = getTextSelection(target);
    const hasSelection = end > start;
    const prefixAt = (index) => (typeof prefixForIndex === 'function' ? prefixForIndex(index) : prefixForIndex);
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    if (!hasSelection) {
      let lineEnd = value.indexOf('\n', start);
      if (lineEnd === -1) lineEnd = value.length;
      const line = value.slice(lineStart, lineEnd);
      const prefix = prefixAt(0);
      if (/^[ \t]*$/.test(line)) {
        const inserted = prefix + placeholder;
        applyTextReplacement(target, lineStart, lineEnd, inserted, prefix.length, prefix.length + placeholder.length);
        return;
      }
      const inserted = prefix + line;
      const caret = Math.min(inserted.length, start - lineStart + prefix.length);
      applyTextReplacement(target, lineStart, lineEnd, inserted, caret, caret);
      return;
    }
    let effectiveEnd = end;
    if (value[end - 1] === '\n') effectiveEnd = end - 1;
    let lineEnd = value.indexOf('\n', effectiveEnd);
    if (lineEnd === -1) lineEnd = value.length;
    const block = value.slice(lineStart, lineEnd);
    const transformed = block
      .split('\n')
      .map((line, index) => prefixAt(index) + line)
      .join('\n');
    applyTextReplacement(target, lineStart, lineEnd, transformed, 0, transformed.length);
  }

  function insertBlock(target, core, innerStart, innerEnd) {
    const { value, start, end } = getTextSelection(target);
    let prefix = '';
    let suffix = '';
    if (start > 0) {
      if (!value.slice(0, start).endsWith('\n')) prefix = '\n\n';
      else if (!value.slice(0, start).endsWith('\n\n')) prefix = '\n';
    }
    if (end < value.length) {
      if (!value.slice(end).startsWith('\n')) suffix = '\n\n';
      else if (!value.slice(end).startsWith('\n\n')) suffix = '\n';
    }
    const inserted = prefix + core + suffix;
    const base = prefix.length;
    const relStart = typeof innerStart === 'number' ? innerStart : core.length;
    const relEnd = typeof innerEnd === 'number' ? innerEnd : relStart;
    applyTextReplacement(target, start, end, inserted, base + relStart, base + relEnd);
  }

  function insertCodeBlock(target) {
    const { selected } = getTextSelection(target);
    const content = selected || 'código';
    const core = '```\n' + content + '\n```';
    insertBlock(target, core, 4, 4 + content.length);
  }

  function insertLink(target) {
    const { start, end, selected } = getTextSelection(target);
    const placeholder = 'texto';
    if (selected) {
      const inserted = `[${selected}](https://)`;
      const urlStart = 1 + selected.length + 2;
      applyTextReplacement(target, start, end, inserted, urlStart, urlStart + 'https://'.length);
    } else {
      const inserted = `[${placeholder}](https://)`;
      applyTextReplacement(target, start, end, inserted, 1, 1 + placeholder.length);
    }
  }

  function insertSeparator(target) {
    insertBlock(target, '---', 3, 3);
  }

  function applyMarkdownAction(target, action) {
    switch (action) {
      case 'h2':
        applyHeading(target, 2);
        break;
      case 'h3':
        applyHeading(target, 3);
        break;
      case 'bold':
        wrapInline(target, '**', 'texto');
        break;
      case 'italic':
        wrapInline(target, '*', 'texto');
        break;
      case 'strike':
        wrapInline(target, '~~', 'texto');
        break;
      case 'ul':
        applyLinePrefix(target, '- ', 'texto');
        break;
      case 'ol':
        applyLinePrefix(target, (index) => `${index + 1}. `, 'texto');
        break;
      case 'quote':
        applyLinePrefix(target, '> ', 'texto');
        break;
      case 'code':
        wrapInline(target, '`', 'código');
        break;
      case 'codeblock':
        insertCodeBlock(target);
        break;
      case 'link':
        insertLink(target);
        break;
      case 'hr':
        insertSeparator(target);
        break;
      default:
        break;
    }
  }

  // --- investigación: notas y fuentes -------------------------------------

  function selectTab(tab) {
    const active =
      tab === 'research' ? 'research' : tab === 'zettel' ? 'zettel' : 'post';
    state.activeTab = active;
    const entries = [
      { key: 'post', panel: panelPost, button: tabBtnPost },
      { key: 'research', panel: panelResearch, button: tabBtnResearch },
      { key: 'zettel', panel: panelZettel, button: tabBtnZettel },
    ];
    for (const entry of entries) {
      if (entry.panel) entry.panel.hidden = active !== entry.key;
      if (entry.button) {
        const selected = active === entry.key;
        entry.button.setAttribute('aria-selected', selected ? 'true' : 'false');
        entry.button.tabIndex = selected ? 0 : -1;
      }
    }
    if (active === 'zettel' && !state.zettelsLoaded) {
      loadZettels();
    }
  }

  function setResearchStatus(text, isError) {
    if (!notesStatus) return;
    notesStatus.textContent = text || '';
    notesStatus.classList.toggle('error', Boolean(isError));
  }

  function normalizeSource(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const out = {
      kind: Object.prototype.hasOwnProperty.call(RESEARCH_KINDS, src.kind) ? src.kind : 'web',
      title: typeof src.title === 'string' ? src.title : '',
      authors: typeof src.authors === 'string' ? src.authors : '',
      year: typeof src.year === 'string' ? src.year : '',
      url: typeof src.url === 'string' ? src.url : '',
      accessed_on: typeof src.accessed_on === 'string' ? src.accessed_on : '',
      status: Object.prototype.hasOwnProperty.call(RESEARCH_STATUSES, src.status)
        ? src.status
        : 'por_leer',
      quote: typeof src.quote === 'string' ? src.quote : '',
      annotation: typeof src.annotation === 'string' ? src.annotation : '',
    };
    if (typeof src.id === 'number' && Number.isFinite(src.id)) out.id = src.id;
    if (typeof src.slug === 'string') out.slug = src.slug;
    if (typeof src.created_at === 'string') out.created_at = src.created_at;
    if (typeof src.updated_at === 'string') out.updated_at = src.updated_at;
    return out;
  }

  function sourceForPayload(source) {
    const out = {
      kind: source.kind || 'web',
      title: source.title || '',
      authors: source.authors || '',
      year: source.year || '',
      url: source.url || '',
      accessed_on: source.accessed_on || '',
      status: source.status || 'por_leer',
      quote: source.quote || '',
      annotation: source.annotation || '',
    };
    if (typeof source.id === 'number' && Number.isFinite(source.id)) out.id = source.id;
    return out;
  }

  function isValidHttpUrl(raw) {
    const url = String(raw == null ? '' : raw).trim();
    if (!/^https?:\/\//i.test(url)) return false;
    if (/[\u0000-\u001f\u007f\s]/.test(url)) return false;
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch (err) {
      return false;
    }
  }

  function sourceMarkdown(source) {
    return `[${source.title}](${String(source.url || '').trim()})`;
  }

  function updateResearchLock() {
    const locked = researchState.locked;
    if (researchLocked) researchLocked.hidden = !locked;
    if (researchFields) researchFields.disabled = locked;
    const controls = [
      notesInput,
      notesSaveBtn,
      sourceTitleInput,
      sourceUrlInput,
      sourceKindSelect,
      sourceAuthorsInput,
      sourceYearInput,
      sourceStatusSelect,
      sourceQuoteInput,
      sourceAnnotationInput,
      sourceSubmitBtn,
      sourceCancelBtn,
    ];
    for (const control of controls) {
      if (control) control.disabled = locked;
    }
    if (notesToolbar) {
      for (const button of notesToolbar.querySelectorAll('button')) {
        button.disabled = locked;
      }
    }
  }

  function resetSourceForm() {
    researchState.editingId = null;
    if (sourceForm) sourceForm.reset();
    if (sourceKindSelect) sourceKindSelect.value = 'web';
    if (sourceStatusSelect) sourceStatusSelect.value = 'por_leer';
    if (sourceError) {
      sourceError.hidden = true;
      sourceError.textContent = '';
    }
    if (sourceSubmitBtn) sourceSubmitBtn.textContent = 'Agregar fuente';
    if (sourceCancelBtn) sourceCancelBtn.hidden = true;
  }

  function makeButton(label, className, disabled) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.disabled = Boolean(disabled);
    return button;
  }

  function renderSourceFilters() {
    if (!sourcesFilters) return;
    sourcesFilters.textContent = '';
    const total = researchState.sources.length;
    const counts = { por_leer: 0, leyendo: 0, usado: 0, descartado: 0 };
    for (const source of researchState.sources) {
      if (Object.prototype.hasOwnProperty.call(counts, source.status)) {
        counts[source.status] += 1;
      }
    }
    const entries = [{ key: 'all', label: 'Todas', count: total }].concat(
      RESEARCH_STATUS_ORDER.map((key) => ({
        key,
        label: RESEARCH_STATUSES[key],
        count: counts[key],
      }))
    );
    for (const entry of entries) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'filter-chip';
      button.dataset.filter = entry.key;
      button.setAttribute('aria-pressed', researchState.filter === entry.key ? 'true' : 'false');
      button.setAttribute('aria-label', `${entry.label}: ${entry.count}`);
      button.disabled = researchState.locked;
      const label = document.createElement('span');
      label.textContent = entry.label;
      const count = document.createElement('span');
      count.className = 'filter-count';
      count.textContent = String(entry.count);
      button.appendChild(label);
      button.appendChild(document.createTextNode(' '));
      button.appendChild(count);
      button.addEventListener('click', () => {
        if (researchState.locked) return;
        researchState.filter = entry.key;
        renderSources();
      });
      sourcesFilters.appendChild(button);
    }
  }

  function renderSources() {
    if (!sourcesList) return;
    if (sourcesCount) sourcesCount.textContent = String(researchState.sources.length);
    renderSourceFilters();
    sourcesList.textContent = '';
    const visible = researchState.sources
      .slice()
      .reverse()
      .filter((source) => researchState.filter === 'all' || source.status === researchState.filter);
    if (!visible.length) {
      const empty = document.createElement('li');
      empty.className = 'sources-empty';
      empty.textContent =
        researchState.sources.length === 0
          ? 'Todavía no hay fuentes. Agrega la primera arriba.'
          : 'No hay fuentes en este estado.';
      sourcesList.appendChild(empty);
      return;
    }
    const locked = researchState.locked;
    for (const source of visible) {
      const card = document.createElement('li');
      card.className = 'source-card';
      card.dataset.sourceId = String(source.id != null ? source.id : '');

      const heading = document.createElement('h3');
      heading.className = 'source-title';
      const titleText = source.title || 'Sin título';
      if (isValidHttpUrl(source.url)) {
        const link = document.createElement('a');
        link.href = source.url.trim();
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = titleText;
        heading.appendChild(link);
      } else {
        const span = document.createElement('span');
        span.textContent = titleText;
        heading.appendChild(span);
      }
      card.appendChild(heading);

      const meta = document.createElement('div');
      meta.className = 'source-meta';
      const kindSpan = document.createElement('span');
      kindSpan.className = 'source-kind';
      kindSpan.textContent = RESEARCH_KINDS[source.kind] || RESEARCH_KINDS.otro;
      meta.appendChild(kindSpan);
      if (source.authors) {
        const authorsSpan = document.createElement('span');
        authorsSpan.className = 'source-authors';
        authorsSpan.textContent = source.authors;
        meta.appendChild(authorsSpan);
      }
      if (source.year) {
        const yearSpan = document.createElement('span');
        yearSpan.className = 'source-year';
        yearSpan.textContent = source.year;
        meta.appendChild(yearSpan);
      }
      const statusKey = Object.prototype.hasOwnProperty.call(RESEARCH_STATUSES, source.status)
        ? source.status
        : 'por_leer';
      const statusBadge = document.createElement('span');
      statusBadge.className = `status-badge status-${statusKey}`;
      statusBadge.textContent = RESEARCH_STATUSES[statusKey];
      meta.appendChild(statusBadge);
      card.appendChild(meta);

      if (source.quote) {
        const quote = document.createElement('blockquote');
        quote.className = 'source-quote';
        quote.textContent = source.quote;
        card.appendChild(quote);
      }
      if (source.annotation) {
        const annotation = document.createElement('p');
        annotation.className = 'source-annotation';
        annotation.textContent = source.annotation;
        card.appendChild(annotation);
      }

      const actions = document.createElement('div');
      actions.className = 'source-actions';
      const hasUrl = Boolean(String(source.url || '').trim());
      const editSourceBtn = makeButton('Editar', 'btn btn-ghost btn-small', locked);
      editSourceBtn.addEventListener('click', () => {
        if (researchState.locked) return;
        startEditingSource(source.id);
      });
      const copySourceBtn = makeButton('Copiar enlace', 'btn btn-ghost btn-small', locked || !hasUrl);
      copySourceBtn.addEventListener('click', () => {
        if (copySourceBtn.disabled) return;
        copySourceLink(source);
      });
      const insertSourceBtn = makeButton(
        'Insertar en artículo',
        'btn btn-ghost btn-small',
        locked || !hasUrl
      );
      insertSourceBtn.addEventListener('click', () => {
        if (insertSourceBtn.disabled) return;
        insertSourceIntoPost(source);
      });
      const removeSourceBtn = makeButton(
        'Eliminar',
        'btn btn-ghost btn-small source-delete',
        locked
      );
      removeSourceBtn.addEventListener('click', () => {
        if (researchState.locked) return;
        deleteSource(source.id);
      });
      actions.appendChild(editSourceBtn);
      actions.appendChild(copySourceBtn);
      actions.appendChild(insertSourceBtn);
      actions.appendChild(removeSourceBtn);
      card.appendChild(actions);
      sourcesList.appendChild(card);
    }
  }

  async function copySourceLink(source) {
    const text = sourceMarkdown(source);
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (err) {
        // intenta el método clásico
      }
    }
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.setAttribute('readonly', '');
    helper.className = 'clipboard-helper';
    document.body.appendChild(helper);
    helper.select();
    try {
      document.execCommand('copy');
    } catch (err) {
      // sin portapapeles disponible
    }
    document.body.removeChild(helper);
  }

  function insertSourceIntoPost(source) {
    const url = String(source.url || '').trim();
    if (!url) return;
    const markdown = sourceMarkdown(source);
    selectTab('post');
    insertParagraphMarkdown(markdown);
  }

  function startEditingSource(id) {
    const source = researchState.sources.find((item) => item.id === id);
    if (!source) return;
    researchState.editingId = id;
    sourceTitleInput.value = source.title || '';
    sourceUrlInput.value = source.url || '';
    sourceKindSelect.value = Object.prototype.hasOwnProperty.call(RESEARCH_KINDS, source.kind)
      ? source.kind
      : 'web';
    sourceAuthorsInput.value = source.authors || '';
    sourceYearInput.value = source.year || '';
    sourceStatusSelect.value = Object.prototype.hasOwnProperty.call(RESEARCH_STATUSES, source.status)
      ? source.status
      : 'por_leer';
    sourceQuoteInput.value = source.quote || '';
    sourceAnnotationInput.value = source.annotation || '';
    if (sourceError) {
      sourceError.hidden = true;
      sourceError.textContent = '';
    }
    if (sourceSubmitBtn) sourceSubmitBtn.textContent = 'Guardar fuente';
    if (sourceCancelBtn) sourceCancelBtn.hidden = false;
    sourceTitleInput.focus();
  }

  function deleteSource(id) {
    const index = researchState.sources.findIndex((item) => item.id === id);
    if (index === -1) return;
    researchState.sources.splice(index, 1);
    if (researchState.editingId === id) {
      resetSourceForm();
    }
    renderSources();
    markResearchEdited(true);
  }

  function clearResearchDebounce() {
    if (researchState.debounceTimer) {
      window.clearTimeout(researchState.debounceTimer);
      researchState.debounceTimer = null;
    }
  }

  function markResearchEdited(immediate) {
    if (researchState.locked || !state.currentSlug) return;
    researchState.version += 1;
    state.researchDirty = true;
    clearResearchDebounce();
    setResearchStatus('Guardando…', false);
    if (immediate) {
      startResearchSaveLoop();
    } else {
      researchState.debounceTimer = window.setTimeout(() => {
        researchState.debounceTimer = null;
        startResearchSaveLoop();
      }, RESEARCH_SAVE_DEBOUNCE_MS);
    }
  }

  function applySavedResearch(saved, payload) {
    if (!saved || typeof saved !== 'object') return;
    const savedSources = Array.isArray(saved.sources) ? saved.sources.map(normalizeSource) : [];
    const currentPayload = researchState.sources.map(sourceForPayload);
    const unchanged = JSON.stringify(currentPayload) === JSON.stringify(payload.sources);
    if (unchanged) {
      const oldPositiveIds = new Set(
        researchState.sources
          .map((source) => source.id)
          .filter((id) => typeof id === 'number' && id > 0)
      );
      const oldTempIds = researchState.sources
        .filter((source) => !(typeof source.id === 'number' && source.id > 0))
        .map((source) => source.id);
      const savedNewIds = savedSources
        .filter((source) => !oldPositiveIds.has(source.id))
        .map((source) => source.id);
      const idMap = new Map();
      for (let i = 0; i < oldTempIds.length && i < savedNewIds.length; i++) {
        if (typeof oldTempIds[i] === 'number') {
          idMap.set(oldTempIds[i], savedNewIds[i]);
        }
      }
      if (researchState.editingId !== null && idMap.has(researchState.editingId)) {
        researchState.editingId = idMap.get(researchState.editingId);
      }
      researchState.sources = savedSources;
      return;
    }
    const payloadPositiveIds = new Set(
      payload.sources
        .map((source) => source.id)
        .filter((id) => typeof id === 'number' && id > 0)
    );
    const payloadTempIds = payload.sources
      .filter((source) => !(typeof source.id === 'number' && source.id > 0))
      .map((source) => source.id);
    const savedNewIds = savedSources
      .filter((source) => !payloadPositiveIds.has(source.id))
      .map((source) => source.id);
    const idMap = new Map();
    for (let i = 0; i < payloadTempIds.length && i < savedNewIds.length; i++) {
      if (typeof payloadTempIds[i] === 'number') {
        idMap.set(payloadTempIds[i], savedNewIds[i]);
      }
    }
    const savedById = new Map(savedSources.map((source) => [source.id, source]));
    researchState.sources = researchState.sources.map((source) => {
      if (typeof source.id === 'number' && source.id > 0) return source;
      if (idMap.has(source.id)) {
        const newId = idMap.get(source.id);
        const next = Object.assign({}, source, { id: newId });
        const serverCopy = savedById.get(newId);
        if (serverCopy) {
          if (!next.created_at && serverCopy.created_at) next.created_at = serverCopy.created_at;
          if (!next.updated_at && serverCopy.updated_at) next.updated_at = serverCopy.updated_at;
          if (next.slug === undefined && serverCopy.slug) next.slug = serverCopy.slug;
        }
        return next;
      }
      return source;
    });
    if (researchState.editingId !== null && idMap.has(researchState.editingId)) {
      researchState.editingId = idMap.get(researchState.editingId);
    }
  }

  function updatePostResearchSummary(slug, saved) {
    if (!saved || typeof saved !== 'object') return;
    const post = state.posts.find((item) => item.slug === slug);
    if (!post) return;
    post.has_notes = typeof saved.notes === 'string' && saved.notes !== '';
    post.sources_count = Array.isArray(saved.sources) ? saved.sources.length : 0;
    renderPostList();
  }

  function startResearchSaveLoop() {
    if (!state.currentSlug || researchState.locked) {
      return Promise.resolve({ ok: false, error: 'sin post guardado' });
    }
    if (researchState.saving) {
      researchState.queued = true;
      return researchState.savePromise;
    }
    researchState.saving = true;
    const loop = (async () => {
      let result = { ok: true };
      try {
        while (true) {
          researchState.queued = false;
          const slug = state.currentSlug;
          if (!slug || researchState.locked) {
            result = { ok: false, error: 'sin post guardado' };
            break;
          }
          const version = researchState.version;
          const payload = {
            slug,
            notes: notesInput.value,
            sources: researchState.sources.map(sourceForPayload),
          };
          setResearchStatus('Guardando…', false);
          let response;
          try {
            response = await apiJson('/api/research', { method: 'PUT', body: payload });
          } catch (err) {
            if (err && err.message === 'no autorizado') {
              result = { ok: false, error: 'no autorizado' };
              break;
            }
            const msg = 'Error de red al guardar la investigación.';
            setResearchStatus(`Error: ${msg}`, true);
            result = { ok: false, error: msg };
            break;
          }
          if (state.currentSlug !== slug) {
            result = { ok: false, error: 'post cambiado' };
            break;
          }
          if (!response.ok) {
            const msg =
              (response.data && response.data.error) ||
              'No se pudo guardar la investigación.';
            setResearchStatus(`Error: ${msg}`, true);
            result = { ok: false, error: msg };
            break;
          }
          applySavedResearch(response.data, payload);
          updatePostResearchSummary(slug, response.data);
          const previousLinked = zettelRefsKey(researchState.linkedZettels);
          researchState.linkedZettels = normalizeZettelRefs(
            response.data && response.data.linked_zettels
          );
          renderLinkedZettels();
          if (zettelRefsKey(researchState.linkedZettels) !== previousLinked && state.zettelsLoaded) {
            loadZettels();
          }
          renderSources();
          if (researchState.version === version) {
            state.researchDirty = false;
            setResearchStatus(`Guardado · ${timeNow()}`, false);
          } else {
            researchState.queued = true;
            setResearchStatus('Guardando…', false);
          }
          if (!researchState.queued) {
            result = { ok: true };
            break;
          }
        }
      } finally {
        researchState.saving = false;
        researchState.savePromise = null;
        researchState.queued = false;
      }
      return result;
    })();
    researchState.savePromise = loop;
    return loop;
  }

  function saveNotesNow() {
    if (researchState.locked || !state.currentSlug) return;
    clearResearchDebounce();
    startResearchSaveLoop();
  }

  async function flushResearchSave() {
    if (!state.currentSlug || researchState.locked) return { ok: true };
    const hasPending =
      state.researchDirty ||
      researchState.saving ||
      researchState.queued ||
      Boolean(researchState.debounceTimer);
    if (!hasPending) return { ok: true };
    clearResearchDebounce();
    return startResearchSaveLoop();
  }

  async function flushResearchBeforeLeave() {
    if (!state.currentSlug || researchState.locked) return true;
    const hasPending =
      state.researchDirty ||
      researchState.saving ||
      researchState.queued ||
      Boolean(researchState.debounceTimer);
    if (!hasPending) return true;
    const result = await flushResearchSave();
    if (result && result.ok) return true;
    return window.confirm('No se pudo guardar la investigación. ¿Continuar de todos modos?');
  }

  async function loadResearch(slug) {
    clearResearchDebounce();
    researchState.version += 1;
    researchState.loadToken += 1;
    const token = researchState.loadToken;
    state.researchDirty = false;
    resetSourceForm();
    researchState.filter = 'all';
    setResearchStatus('', false);
    if (!slug) {
      researchState.locked = true;
      researchState.slug = null;
      researchState.sources = [];
      researchState.linkedZettels = [];
      notesInput.value = '';
      updateResearchLock();
      renderSources();
      renderLinkedZettels();
      return;
    }
    researchState.locked = false;
    researchState.slug = slug;
    notesInput.value = '';
    researchState.sources = [];
    researchState.linkedZettels = [];
    updateResearchLock();
    renderSources();
    renderLinkedZettels();
    let result;
    try {
      result = await apiJson(`/api/research?slug=${encodeURIComponent(slug)}`);
    } catch (err) {
      if (err && err.message === 'no autorizado') return;
      if (token !== researchState.loadToken) return;
      setResearchStatus('Error: error de red al cargar la investigación.', true);
      return;
    }
    if (token !== researchState.loadToken || state.currentSlug !== slug) return;
    if (!result.ok) {
      const msg = (result.data && result.data.error) || 'No se pudo cargar la investigación.';
      setResearchStatus(`Error: ${msg}`, true);
      return;
    }
    const doc = result.data && typeof result.data === 'object' ? result.data : {};
    notesInput.value = typeof doc.notes === 'string' ? doc.notes : '';
    researchState.sources = Array.isArray(doc.sources) ? doc.sources.map(normalizeSource) : [];
    researchState.linkedZettels = normalizeZettelRefs(doc.linked_zettels);
    researchState.version += 1;
    state.researchDirty = false;
    renderSources();
    renderLinkedZettels();
  }

  // --- zettelkasten: notas enlazadas --------------------------------------

  function normalizeZettelRefs(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      if (typeof item.id !== 'number' || !Number.isFinite(item.id)) continue;
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const title =
        typeof item.title === 'string' && item.title ? item.title : `Nota ${item.id}`;
      out.push({ id: item.id, title });
    }
    return out;
  }

  function zettelRefsKey(items) {
    return (items || []).map((item) => `${item.id}:${item.title}`).join('|');
  }

  function renderZettelChips(container, items, options) {
    if (!container) return;
    const chipsHost = container.querySelector('.zettel-chips') || container;
    chipsHost.textContent = '';
    const list = Array.isArray(items) ? items : [];
    container.hidden = list.length === 0;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'zettel-chip';
      chip.textContent =
        typeof item.title === 'string' && item.title ? item.title : 'Sin título';
      if (options && typeof options.titleAttr === 'function') {
        const attr = options.titleAttr(item);
        if (attr) chip.title = attr;
      }
      if (options && typeof options.onClick === 'function') {
        chip.addEventListener('click', () => {
          options.onClick(item);
        });
      }
      chipsHost.appendChild(chip);
    }
  }

  function renderLinkedZettels() {
    if (!rLinkedZettels) return;
    renderZettelChips(rLinkedZettels, researchState.linkedZettels, {
      titleAttr: (item) => item.title,
      onClick: async (item) => {
        const opened = await openZettel(item.id);
        if (opened) selectTab('zettel');
      },
    });
  }

  function setZettelStatus(text, isError) {
    if (!zStatus) return;
    zStatus.textContent = text || '';
    zStatus.classList.toggle('error', Boolean(isError));
  }

  function showZettelEditor(visible) {
    if (zEmpty) zEmpty.hidden = Boolean(visible);
    if (zettelForm) zettelForm.hidden = !visible;
  }

  function updateZettelDeleteButton() {
    if (!zDeleteBtn) return;
    zDeleteBtn.hidden = state.zettelId == null;
  }

  function renderZettelRelations(detail) {
    const note = detail && typeof detail === 'object' ? detail : null;
    const links = note && Array.isArray(note.links) ? note.links : [];
    const backlinks = note && Array.isArray(note.backlinks) ? note.backlinks : [];
    const posts = note && Array.isArray(note.posts) ? note.posts : [];
    renderZettelChips(zLinksBlock, links, {
      titleAttr: (item) => item.title,
      onClick: async (item) => {
        await openZettel(item.id);
      },
    });
    renderZettelChips(zBacklinksBlock, backlinks, {
      titleAttr: (item) => item.title,
      onClick: async (item) => {
        await openZettel(item.id);
      },
    });
    renderZettelChips(zPostsBlock, posts, {
      titleAttr: (item) => item.slug || '',
      onClick: async (item) => {
        await openPostFromZettel(item);
      },
    });
  }

  function renderZettelList() {
    if (!zList) return;
    zList.textContent = '';
    if (!state.zettels.length) {
      const empty = document.createElement('li');
      empty.className = 'zettel-list-empty';
      empty.textContent = state.zettelSearch.trim()
        ? 'Sin resultados.'
        : 'No hay notas todavía.';
      zList.appendChild(empty);
      return;
    }
    for (const note of state.zettels) {
      if (!note || typeof note !== 'object') continue;
      const noteId = typeof note.id === 'number' ? note.id : Number(note.id);
      if (!Number.isFinite(noteId)) continue;
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'zettel-card';
      if (noteId === state.zettelId) {
        button.classList.add('selected');
        button.setAttribute('aria-current', 'true');
      }
      const title = document.createElement('span');
      title.className = 'zettel-card-title';
      title.textContent =
        typeof note.title === 'string' && note.title ? note.title : 'Sin título';
      button.appendChild(title);
      if (typeof note.snippet === 'string' && note.snippet) {
        const snippet = document.createElement('span');
        snippet.className = 'zettel-card-snippet';
        snippet.textContent = note.snippet;
        button.appendChild(snippet);
      }
      const metaParts = [];
      const linksCount = Number(note.links_count) || 0;
      const backlinksCount = Number(note.backlinks_count) || 0;
      const postsCount = Number(note.posts_count) || 0;
      if (linksCount > 0) metaParts.push(`${linksCount} enlaces`);
      if (backlinksCount > 0) metaParts.push(`${backlinksCount} backlinks`);
      if (postsCount > 0) metaParts.push(`${postsCount} posts`);
      if (metaParts.length) {
        const meta = document.createElement('span');
        meta.className = 'zettel-card-meta';
        meta.textContent = metaParts.join(' · ');
        button.appendChild(meta);
      }
      button.addEventListener('click', async () => {
        await openZettel(noteId);
      });
      li.appendChild(button);
      zList.appendChild(li);
    }
  }

  async function loadZettels() {
    const token = ++state.zettelLoadToken;
    const query = state.zettelSearch.trim();
    const path = query
      ? `/api/zettels?q=${encodeURIComponent(query)}`
      : '/api/zettels';
    let result;
    try {
      result = await apiJson(path);
    } catch (err) {
      if (err && err.message === 'no autorizado') return;
      return;
    }
    if (token !== state.zettelLoadToken) return;
    if (!result.ok) return;
    const data = result.data && typeof result.data === 'object' ? result.data : {};
    state.zettels = Array.isArray(data.zettels) ? data.zettels : [];
    state.zettelsLoaded = true;
    renderZettelList();
  }

  function clearZettelDebounce() {
    if (state.zettelDebounceTimer) {
      window.clearTimeout(state.zettelDebounceTimer);
      state.zettelDebounceTimer = null;
    }
  }

  function markZettelEdited(immediate) {
    state.zettelDirty = true;
    state.zettelVersion += 1;
    clearZettelDebounce();
    setZettelStatus('Guardando…', false);
    if (immediate) {
      startZettelSaveLoop();
    } else {
      state.zettelDebounceTimer = window.setTimeout(() => {
        state.zettelDebounceTimer = null;
        startZettelSaveLoop();
      }, ZETTEL_SAVE_DEBOUNCE_MS);
    }
  }

  function startZettelSaveLoop() {
    if (state.zettelSaving) {
      state.zettelQueued = true;
      return state.zettelSavePromise || Promise.resolve({ ok: false, error: 'guardando' });
    }
    state.zettelSaving = true;
    const loop = (async () => {
      let result = { ok: true };
      try {
        while (true) {
          state.zettelQueued = false;
          const session = state.zettelEditorToken;
          const title = zTitleInput.value.trim();
          if (!title) {
            const msg = 'El título es obligatorio.';
            setZettelStatus(`Error: ${msg}`, true);
            result = { ok: false, error: msg };
            break;
          }
          const payload = {
            id: state.zettelId,
            title: zTitleInput.value,
            body: zBodyInput.value,
          };
          const version = state.zettelVersion;
          setZettelStatus('Guardando…', false);
          let response;
          try {
            response = await apiJson('/api/zettel', { method: 'PUT', body: payload });
          } catch (err) {
            if (err && err.message === 'no autorizado') {
              result = { ok: false, error: 'no autorizado' };
              break;
            }
            const msg = 'Error de red al guardar la nota.';
            setZettelStatus(`Error: ${msg}`, true);
            result = { ok: false, error: msg };
            break;
          }
          if (session !== state.zettelEditorToken) {
            result = { ok: false, error: 'nota cambiada' };
            break;
          }
          if (!response.ok) {
            const msg =
              (response.data && response.data.error) || 'No se pudo guardar la nota.';
            setZettelStatus(`Error: ${msg}`, true);
            result = { ok: false, error: msg };
            break;
          }
          const saved =
            response.data && typeof response.data === 'object' ? response.data : null;
          if (!saved) {
            const msg = 'No se pudo guardar la nota.';
            setZettelStatus(`Error: ${msg}`, true);
            result = { ok: false, error: msg };
            break;
          }
          if (typeof saved.id === 'number' && Number.isFinite(saved.id)) {
            state.zettelId = saved.id;
          }
          state.zettelData = saved;
          updateZettelDeleteButton();
          if (state.zettelVersion === version) {
            if (typeof saved.title === 'string' && saved.title !== payload.title) {
              zTitleInput.value = saved.title;
            }
            state.zettelDirty = false;
            setZettelStatus(`Guardado · ${timeNow()}`, false);
          } else {
            state.zettelQueued = true;
            setZettelStatus('Guardando…', false);
          }
          renderZettelRelations(saved);
          loadZettels();
          if (!state.zettelQueued) {
            result = { ok: true };
            break;
          }
        }
      } finally {
        state.zettelSaving = false;
        state.zettelSavePromise = null;
        state.zettelQueued = false;
      }
      return result;
    })();
    state.zettelSavePromise = loop;
    return loop;
  }

  function saveZettelNow() {
    clearZettelDebounce();
    startZettelSaveLoop();
  }

  async function flushZettelSave() {
    const hasPending =
      state.zettelDirty ||
      state.zettelSaving ||
      state.zettelQueued ||
      Boolean(state.zettelDebounceTimer);
    if (!hasPending) return { ok: true };
    clearZettelDebounce();
    return startZettelSaveLoop();
  }

  async function flushZettelBeforeLeave() {
    const hasPending =
      state.zettelDirty ||
      state.zettelSaving ||
      state.zettelQueued ||
      Boolean(state.zettelDebounceTimer);
    if (!hasPending) return true;
    const result = await flushZettelSave();
    if (result && result.ok) return true;
    return window.confirm('No se pudo guardar la nota. ¿Continuar de todos modos?');
  }

  function clearZettelEditor() {
    state.zettelEditorToken += 1;
    clearZettelDebounce();
    state.zettelId = null;
    state.zettelData = null;
    state.zettelDirty = false;
    state.zettelVersion += 1;
    zTitleInput.value = '';
    zBodyInput.value = '';
    setZettelStatus('', false);
    updateZettelDeleteButton();
    renderZettelRelations(null);
    showZettelEditor(false);
    renderZettelList();
  }

  async function newZettel() {
    if (!(await flushZettelBeforeLeave())) return false;
    state.zettelEditorToken += 1;
    clearZettelDebounce();
    state.zettelId = null;
    state.zettelData = null;
    state.zettelDirty = false;
    state.zettelVersion += 1;
    zTitleInput.value = '';
    zBodyInput.value = '';
    setZettelStatus('', false);
    updateZettelDeleteButton();
    renderZettelRelations(null);
    showZettelEditor(true);
    renderZettelList();
    zTitleInput.focus();
    return true;
  }

  async function openZettel(zettelId) {
    if (!(await flushZettelBeforeLeave())) return false;
    state.zettelEditorToken += 1;
    const token = state.zettelEditorToken;
    clearZettelDebounce();
    let result;
    try {
      result = await apiJson(`/api/zettel?id=${encodeURIComponent(zettelId)}`);
    } catch (err) {
      if (err && err.message === 'no autorizado') return false;
      setZettelStatus('Error: error de red al cargar la nota.', true);
      return false;
    }
    if (token !== state.zettelEditorToken) return false;
    if (!result.ok) {
      const msg = (result.data && result.data.error) || 'No se pudo cargar la nota.';
      setZettelStatus(`Error: ${msg}`, true);
      return false;
    }
    const note = result.data && typeof result.data === 'object' ? result.data : {};
    state.zettelId =
      typeof note.id === 'number' && Number.isFinite(note.id) ? note.id : zettelId;
    state.zettelData = note;
    state.zettelDirty = false;
    state.zettelVersion += 1;
    zTitleInput.value = typeof note.title === 'string' ? note.title : '';
    zBodyInput.value = typeof note.body === 'string' ? note.body : '';
    setZettelStatus('', false);
    updateZettelDeleteButton();
    renderZettelRelations(note);
    showZettelEditor(true);
    renderZettelList();
    return true;
  }

  async function openPostFromZettel(post) {
    if (!post || typeof post.slug !== 'string' || !post.slug) return;
    if (post.slug === state.currentSlug) {
      selectTab('post');
      return;
    }
    if (state.dirty && !window.confirm('Hay cambios sin guardar. ¿Descartarlos?')) {
      return;
    }
    if (!(await flushResearchBeforeLeave())) return;
    if (!(await flushZettelBeforeLeave())) return;
    const loaded = await loadPost(post.slug);
    if (loaded) selectTab('post');
  }

  // --- frontmatter ---------------------------------------------------------

  function splitFrontmatter(raw) {
    const text = String(raw).replace(/\r\n/g, '\n');
    const lines = text.split('\n');
    if (!lines.length || lines[0].trim() !== '---') {
      return { fmLines: [], body: text };
    }
    let end = -1;
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === '---') {
        end = i;
        break;
      }
    }
    if (end === -1) {
      return { fmLines: [], body: text };
    }
    return { fmLines: lines.slice(1, end), body: lines.slice(end + 1).join('\n') };
  }

  function parseScalar(value) {
    const trimmed = String(value || '').trim();
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (typeof parsed === 'string') return parsed;
      } catch (err) {
        return trimmed.slice(1, -1);
      }
    }
    if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
      return trimmed.slice(1, -1).replace(/''/g, "'");
    }
    return trimmed;
  }

  function parseTagsValue(value) {
    const trimmed = String(value || '').trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return parsed.map((item) => String(item));
      } catch (err) {
        // continúa con separación por comas
      }
    }
    return trimmed
      .replace(/^\[|\]$/g, '')
      .split(',')
      .map((item) => parseScalar(item))
      .filter(Boolean);
  }

  function parseRaw(raw) {
    const parts = splitFrontmatter(raw);
    const fields = {};
    const extraLines = [];
    for (const line of parts.fmLines) {
      const match = /^([A-Za-z0-9_-]+):(?:\s*(.*))?$/.exec(line);
      if (!match) {
        extraLines.push(line);
        continue;
      }
      const key = match[1];
      const value = match[2] || '';
      if (
        key === 'title' ||
        key === 'description' ||
        key === 'date' ||
        key === 'tags' ||
        key === 'draft' ||
        key === 'lang' ||
        key === 'translationOf' ||
        key === 'cover'
      ) {
        fields[key] = value;
      } else {
        extraLines.push(line);
      }
    }
    return {
      title: parseScalar(fields.title),
      description: parseScalar(fields.description),
      date: parseScalar(fields.date).slice(0, 10),
      tags: parseTagsValue(fields.tags),
      draft: /^(true|yes|1|on)$/i.test(parseScalar(fields.draft)),
      lang: parseScalar(fields.lang).toLowerCase() === 'en' ? 'en' : 'es',
      translationOf: parseScalar(fields.translationOf || ''),
      cover: parseScalar(fields.cover || ''),
      extraLines,
      body: parts.body.replace(/^\n/, ''),
    };
  }

  function buildRaw() {
    const title = titleInput.value.trim();
    const description = descriptionInput.value.trim();
    const date = dateInput.value;
    const tags = tagsInput.value
      .split(',')
      .map(normalizeTag)
      .filter(Boolean);
    const lang = langInput.value === 'en' ? 'en' : 'es';
    const translationOf = lang === 'en' ? translationOfInput.value.trim() : '';
    const cover = coverInput.value.trim();
    const lines = [
      '---',
      `title: ${JSON.stringify(title)}`,
      `description: ${JSON.stringify(description)}`,
      `date: ${date}`,
      `tags: ${JSON.stringify(tags)}`,
      `draft: ${draftInput.checked ? 'true' : 'false'}`,
      `lang: ${JSON.stringify(lang)}`,
    ];
    if (lang === 'en' && translationOf) {
      lines.push(`translationOf: ${translationOf}`);
    }
    if (cover) {
      lines.push(`cover: ${JSON.stringify(cover)}`);
    }
    for (const extra of state.extraLines) {
      lines.push(extra);
    }
    lines.push('---', '');
    return `${lines.join('\n')}\n${bodyInput.value}`;
  }

  // --- lista de posts ------------------------------------------------------

  function renderPostList() {
    postList.textContent = '';
    renderTranslationOptions();
    if (!state.posts.length) {
      const empty = document.createElement('li');
      empty.className = 'post-meta';
      empty.textContent = 'No hay posts todavía.';
      postList.appendChild(empty);
      return;
    }
    for (const post of state.posts) {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'post-item';
      button.dataset.slug = post.slug;
      if (post.slug === state.currentSlug) {
        button.classList.add('selected');
      }

      const title = document.createElement('span');
      title.className = 'post-title';
      title.textContent = post.title || post.slug;
      button.appendChild(title);

      const meta = document.createElement('span');
      meta.className = 'post-meta';
      const dateSpan = document.createElement('span');
      dateSpan.textContent = post.date || 'sin fecha';
      meta.appendChild(dateSpan);

      const postStateKey =
        normalizePostState(post.state) ||
        (post.scheduled_for ? 'programado' : post.published_at ? 'publicado' : 'borrador');
      const stateChip = document.createElement('span');
      stateChip.className = `state-badge post-state-badge state-${postStateKey}`;
      stateChip.textContent = postStateShortText(postStateKey);
      meta.appendChild(stateChip);

      const langChip = document.createElement('span');
      langChip.className = 'chip chip-lang';
      langChip.textContent = post.lang === 'en' ? 'EN' : 'ES';
      meta.appendChild(langChip);

      if (post.draft) {
        const draftChip = document.createElement('span');
        draftChip.className = 'chip chip-draft';
        draftChip.textContent = 'borrador';
        meta.appendChild(draftChip);
      }
      const sourceChip = document.createElement('span');
      sourceChip.className = 'chip';
      sourceChip.textContent = 'bd';
      meta.appendChild(sourceChip);

      if (post.has_notes) {
        const notesChip = document.createElement('span');
        notesChip.className = 'chip chip-notes';
        notesChip.textContent = 'con notas';
        meta.appendChild(notesChip);
      }
      const sourcesTotal = Number(post.sources_count) || 0;
      if (sourcesTotal > 0) {
        const sourcesChip = document.createElement('span');
        sourcesChip.className = 'chip chip-sources';
        sourcesChip.textContent = sourcesTotal === 1 ? '1 fuente' : `${sourcesTotal} fuentes`;
        meta.appendChild(sourcesChip);
      }
      button.appendChild(meta);

      button.addEventListener('click', async () => {
        if (state.dirty && !window.confirm('Hay cambios sin guardar. ¿Descartarlos?')) {
          return;
        }
        if (!(await flushResearchBeforeLeave())) return;
        await loadPost(post.slug);
      });

      li.appendChild(button);
      postList.appendChild(li);
    }
  }

  async function loadPosts() {
    const result = await apiJson('/api/posts');
    if (!result.ok) {
      setMessage((result.data && result.data.error) || 'No se pudo cargar la lista de posts.', true);
      return;
    }
    state.posts = Array.isArray(result.data) ? result.data : [];
    renderPostList();
    updatePublishNote();
    if (state.currentSlug) {
      syncCurrentMetaFromList();
    }
  }

  async function loadPost(slug) {
    const result = await apiJson(`/api/post?slug=${encodeURIComponent(slug)}`);
    if (!result.ok) {
      window.alert((result.data && result.data.error) || 'No se pudo cargar el post.');
      return false;
    }
    const parsed = parseRaw(result.data.raw || '');
    state.currentSlug = slug;
    state.extraLines = parsed.extraLines;
    state.slugTouched = true;

    titleInput.value = parsed.title;
    slugInput.value = slug;
    dateInput.value = parsed.date || todayISO();
    langInput.value = parsed.lang;
    translationOfInput.value = parsed.translationOf || '';
    syncTranslationField();
    descriptionInput.value = parsed.description;
    coverInput.value = parsed.cover || '';
    refreshCoverPreview();
    tagsInput.value = parsed.tags.join(', ');
    draftInput.checked = parsed.draft;
    bodyInput.value = parsed.body;
    resetImagePanel();
    setMessage('');
    updateDeleteButton();
    if (scheduleInput) {
      scheduleInput.value = toLocalDatetimeInput(result.data.scheduled_for || '');
    }
    setCurrentPostMeta({
      state: result.data.state,
      published_at: result.data.published_at,
      scheduled_for: result.data.scheduled_for,
    });
    renderPostList();
    setDirty(false);
    renderPreviewNow();
    await loadResearch(slug);
    return true;
  }

  async function newPost() {
    if (state.dirty && !window.confirm('Hay cambios sin guardar. ¿Descartarlos?')) {
      return false;
    }
    if (!(await flushResearchBeforeLeave())) {
      return false;
    }
    state.currentSlug = null;
    state.extraLines = [];
    state.slugTouched = false;
    titleInput.value = '';
    slugInput.value = '';
    dateInput.value = todayISO();
    langInput.value = 'es';
    translationOfInput.value = '';
    syncTranslationField();
    descriptionInput.value = '';
    coverInput.value = '';
    refreshCoverPreview();
    tagsInput.value = '';
    draftInput.checked = false;
    bodyInput.value = '';
    resetImagePanel();
    setMessage('');
    updateDeleteButton();
    if (scheduleInput) scheduleInput.value = '';
    setCurrentPostMeta(null);
    renderPostList();
    setDirty(false);
    renderPreviewNow();
    selectTab('post');
    await loadResearch(null);
    titleInput.focus();
    return true;
  }

  // --- estado / polling ----------------------------------------------------

  function stopPolling() {
    if (state.pollTimer) {
      window.clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
    state.pollAttempts = 0;
    state.pollGeneration += 1;
  }

  function showBuildingStatus() {
    stateLine.textContent = 'Estado: building';
    stateLine.title = '';
    stateLine.classList.add('building');
    setSpinner(stateSpinner, true);
  }

  function renderStatus(data) {
    state.lastStatus = data;
    if (!data) {
      stateLine.textContent = 'Estado: —';
      stateLine.title = '';
      stateLine.classList.remove('building');
      setSpinner(stateSpinner, false);
      deployLine.textContent = 'Último despliegue: —';
      return;
    }
    const status = data.status || '—';
    const isBuilding = status === 'building';
    const errorText = data.error ? ` — ${data.error}` : '';
    stateLine.textContent = `Estado: ${status}${errorText}`;
    stateLine.title = data.current_build ? `Build actual: ${data.current_build}` : '';
    stateLine.classList.toggle('building', isBuilding);
    setSpinner(stateSpinner, isBuilding);
    deployLine.textContent = `Último despliegue: ${formatTime(data.finished)} · ${status}`;
  }

  async function fetchStatus() {
    const result = await apiJson('/api/status');
    if (result.ok) {
      renderStatus(result.data);
      return result.data;
    }
    return null;
  }

  function applySettledStatus(data) {
    if (!data) return;
    renderStatus(data);
    if (data.status === 'ok') {
      setMessage(`Publicado · ${timeNow()}`);
    } else if (data.status === 'error') {
      const detail = String(data.error || 'error desconocido').trim() || 'error desconocido';
      setMessage(`Error al publicar: ${detail}`, true);
    }
  }

  function pollStatus(previousBuild, requireNewBuild) {
    stopPolling();
    const generation = state.pollGeneration;
    state.pollAttempts = 0;
    const waitForNew = requireNewBuild !== false;
    const startedAt = Date.now();
    let unchangedSince = null;
    let lastSettled = null;
    setMessage('Publicando…', false, true);
    showBuildingStatus();

    const finishWith = (data) => {
      stopPolling();
      applySettledStatus(data);
    };

    const finishTimedOut = () => {
      stopPolling();
      if (lastSettled) {
        applySettledStatus(lastSettled);
        return;
      }
      const current = state.lastStatus;
      if (current && (current.status === 'ok' || current.status === 'error')) {
        applySettledStatus(current);
        return;
      }
      stateLine.textContent = 'Estado: error';
      stateLine.title = '';
      stateLine.classList.remove('building');
      setSpinner(stateSpinner, false);
      setMessage('Error al publicar: la build tardó demasiado.', true);
    };

    const scheduleNext = (delayMs) => {
      if (generation !== state.pollGeneration) return;
      if (state.pollAttempts >= POLL_MAX_ATTEMPTS) {
        finishTimedOut();
        return;
      }
      state.pollTimer = window.setTimeout(tick, delayMs || POLL_INTERVAL_MS);
    };

    const tick = async () => {
      if (generation !== state.pollGeneration) return;
      state.pollAttempts += 1;
      let data = null;
      try {
        data = await fetchStatus();
      } catch (err) {
        data = null;
      }
      if (generation !== state.pollGeneration) return;
      if (!data) {
        const elapsed = Date.now() - startedAt;
        if (elapsed >= POLL_UNCHANGED_MS) {
          finishTimedOut();
          return;
        }
        scheduleNext(Math.min(POLL_INTERVAL_MS, POLL_UNCHANGED_MS - elapsed));
        return;
      }
      const settled = data.status === 'ok' || data.status === 'error';
      const isNewBuild = data.build !== previousBuild;
      if (settled && (!waitForNew || isNewBuild)) {
        finishWith(data);
        return;
      }
      if (settled) {
        lastSettled = data;
        if (unchangedSince === null) unchangedSince = Date.now();
        const elapsed = Date.now() - unchangedSince;
        if (elapsed >= POLL_UNCHANGED_MS) {
          finishWith(lastSettled);
          return;
        }
        setMessage('Publicando…', false, true);
        showBuildingStatus();
        scheduleNext(Math.min(POLL_INTERVAL_MS, POLL_UNCHANGED_MS - elapsed));
        return;
      }
      if (data.status === 'building') {
        unchangedSince = null;
        setMessage('Publicando…', false, true);
      }
      scheduleNext();
    };

    tick();
  }

  async function refreshAfterChange(previousBuild) {
    await loadPosts();
    renderPostList();
    pollStatus(previousBuild);
  }

  function validatePostForm() {
    const title = titleInput.value.trim();
    const slug = slugInput.value.trim();
    const description = descriptionInput.value.trim();
    const date = dateInput.value;

    if (!title) {
      setMessage('El título es obligatorio.', true);
      titleInput.focus();
      return null;
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      setMessage('Slug inválido: usa minúsculas, números y guiones.', true);
      slugInput.focus();
      return null;
    }
    if (!date) {
      setMessage('La fecha es obligatoria.', true);
      dateInput.focus();
      return null;
    }
    if (!description) {
      setMessage('La descripción es obligatoria.', true);
      descriptionInput.focus();
      return null;
    }
    if (description.length > 200) {
      setMessage('La descripción admite como máximo 200 caracteres.', true);
      descriptionInput.focus();
      return null;
    }
    const lang = langInput.value === 'en' ? 'en' : 'es';
    const translationOf = lang === 'en' ? translationOfInput.value.trim() : '';
    if (translationOf && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(translationOf)) {
      setMessage('Traducción de: usa un slug válido en minúsculas, números y guiones.', true);
      translationOfInput.focus();
      return null;
    }
    return { slug, raw: buildRaw() };
  }

  async function persistPost(payload) {
    const previousSlug = state.currentSlug;
    const result = await apiJson('/api/post', {
      method: 'PUT',
      body: { slug: payload.slug, raw: payload.raw },
    });
    if (!result.ok) {
      setMessage((result.data && result.data.error) || 'No se pudo guardar el post.', true);
      return { ok: false };
    }
    setDirty(false);
    const savedSlug = (result.data && result.data.slug) || payload.slug;
    if (previousSlug && previousSlug !== savedSlug) {
      await flushResearchSave();
      try {
        await apiJson('/api/research/move', {
          method: 'POST',
          body: { from: previousSlug, to: savedSlug },
        });
      } catch (err) {
        if (err && err.message === 'no autorizado') throw err;
      }
    }
    state.currentSlug = savedSlug;
    state.slugTouched = true;
    refreshCoverPreview();
    updateDeleteButton();
    if (previousSlug !== savedSlug) {
      await loadResearch(savedSlug);
    }
    await loadUploads();
    await loadPosts();
    syncCurrentMetaFromList();
    renderPreviewNow();
    return { ok: true, slug: savedSlug };
  }

  // --- acciones ------------------------------------------------------------

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    loginError.hidden = true;
    const password = passwordInput.value;
    if (!password) {
      loginError.textContent = 'Escribe la contraseña.';
      loginError.hidden = false;
      return;
    }
    try {
      const result = await apiJson('/api/login', {
        method: 'POST',
        body: { password },
      });
      if (!result.ok) {
        let message = (result.data && result.data.error) || 'No se pudo iniciar sesión.';
        const retry = result.headers.get('Retry-After');
        if (result.status === 429 && retry) {
          message = `${message} (espera ${retry} s)`;
        }
        loginError.textContent = message;
        loginError.hidden = false;
        return;
      }
      passwordInput.value = '';
      await showEditor();
      await loadPosts();
      await loadUploads();
      await loadPostIfAnyOrNew();
      const status = await fetchStatus();
      if (status && status.status === 'building') {
        pollStatus(status.build, false);
      }
    } catch (err) {
      // apiJson ya muestra el login si es 401
    }
  });

  async function loadPostIfAnyOrNew() {
    if (state.posts.length) {
      await loadPost(state.posts[0].slug);
    } else {
      await newPost();
    }
  }

  logoutBtn.addEventListener('click', async () => {
    if (
      (state.dirty || state.researchDirty || state.zettelDirty) &&
      !window.confirm('Hay cambios sin guardar. ¿Salir de todos modos?')
    ) {
      return;
    }
    setDirty(false);
    try {
      await apiJson('/api/logout', { method: 'POST', body: {} });
    } catch (err) {
      // ignorar
    }
    showLogin('');
  });

  newPostBtn.addEventListener('click', newPost);

  postForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (state.saving) return;
    const payload = validatePostForm();
    if (!payload) return;

    state.saving = true;
    saveBtn.disabled = true;
    setMessage('Guardando…');
    try {
      const saved = await persistPost(payload);
      if (!saved.ok) return;
      setMessage(`Guardado · ${timeNow()}`);
    } catch (err) {
      if (err && err.message !== 'no autorizado') {
        setMessage('Error de red al guardar.', true);
      }
    } finally {
      state.saving = false;
      saveBtn.disabled = false;
    }
  });

  publishBtn.addEventListener('click', async () => {
    if (state.saving) return;
    const payload = validatePostForm();
    if (!payload) return;
    const previousBuild = state.lastStatus ? state.lastStatus.build : null;
    state.saving = true;
    saveBtn.disabled = true;
    publishBtn.disabled = true;
    setMessage('Guardando…');
    try {
      const saved = await persistPost(payload);
      if (!saved.ok) return;
      const slug = saved.slug;
      setMessage('Publicando…', false, true);
      showBuildingStatus();
      let result;
      try {
        result = await apiJson('/api/publish', {
          method: 'POST',
          body: { slug },
        });
      } catch (err) {
        if (err && err.message !== 'no autorizado') {
          setMessage('Error de red al publicar.', true);
          renderStatus(state.lastStatus);
        }
        return;
      }
      if (!result.ok) {
        setMessage((result.data && result.data.error) || 'No se pudo publicar.', true);
        renderStatus(state.lastStatus);
        return;
      }
      await loadPosts();
      syncCurrentMetaFromList();
      if (!state.scheduledFor && scheduleInput) scheduleInput.value = '';
      renderPreviewNow();
      pollStatus(previousBuild);
    } catch (err) {
      if (err && err.message !== 'no autorizado') {
        setMessage('Error de red al publicar.', true);
        renderStatus(state.lastStatus);
      }
    } finally {
      state.saving = false;
      saveBtn.disabled = false;
      publishBtn.disabled = false;
    }
  });

  if (scheduleBtn) {
    scheduleBtn.addEventListener('click', async () => {
      if (state.saving) return;
      let slug = state.currentSlug;
      const localValue = scheduleInput ? scheduleInput.value : '';
      if (!slug) {
        const payload = validatePostForm();
        if (!payload) return;
        state.saving = true;
        saveBtn.disabled = true;
        scheduleBtn.disabled = true;
        setMessage('Guardando…');
        try {
          const saved = await persistPost(payload);
          if (!saved.ok) return;
          slug = saved.slug;
        } catch (err) {
          if (err && err.message !== 'no autorizado') {
            setMessage('Error de red al guardar.', true);
          }
          return;
        } finally {
          state.saving = false;
          saveBtn.disabled = false;
          scheduleBtn.disabled = false;
        }
      }
      if (!slug) return;
      if (!localValue) {
        setMessage('Elige una fecha y hora para programar.', true);
        if (scheduleInput) scheduleInput.focus();
        return;
      }
      const date = new Date(localValue);
      if (Number.isNaN(date.getTime())) {
        setMessage('Fecha y hora inválidas.', true);
        if (scheduleInput) scheduleInput.focus();
        return;
      }
      const iso = date.toISOString();
      scheduleBtn.disabled = true;
      setMessage('Programando…');
      try {
        const result = await apiJson('/api/post/schedule', {
          method: 'POST',
          body: { slug, scheduled_for: iso },
        });
        if (!result.ok) {
          setMessage((result.data && result.data.error) || 'No se pudo programar.', true);
          return;
        }
        const meta = result.data && typeof result.data === 'object' ? result.data : {};
        const scheduled = meta.scheduled_for || iso;
        setCurrentPostMeta({
          state: meta.state || 'programado',
          published_at: meta.published_at !== undefined ? meta.published_at : state.publishedAt,
          scheduled_for: scheduled,
        });
        if (scheduleInput) scheduleInput.value = toLocalDatetimeInput(scheduled);
        await loadPosts();
        setMessage(`Programado · ${formatLocalDateTime(scheduled)}`);
      } catch (err) {
        if (err && err.message !== 'no autorizado') {
          setMessage('Error de red al programar.', true);
        }
      } finally {
        scheduleBtn.disabled = false;
      }
    });
  }

  if (unscheduleBtn) {
    unscheduleBtn.addEventListener('click', async () => {
      if (!state.currentSlug || state.saving) return;
      const slug = state.currentSlug;
      unscheduleBtn.disabled = true;
      setMessage('Quitando programación…');
      try {
        const result = await apiJson('/api/post/schedule', {
          method: 'POST',
          body: { slug, scheduled_for: null },
        });
        if (!result.ok) {
          setMessage(
            (result.data && result.data.error) || 'No se pudo quitar la programación.',
            true
          );
          return;
        }
        const meta = result.data && typeof result.data === 'object' ? result.data : {};
        setCurrentPostMeta({
          state: meta.state || state.postState,
          published_at: meta.published_at !== undefined ? meta.published_at : state.publishedAt,
          scheduled_for: null,
        });
        if (scheduleInput) scheduleInput.value = '';
        await loadPosts();
        setMessage('Programación eliminada');
      } catch (err) {
        if (err && err.message !== 'no autorizado') {
          setMessage('Error de red al quitar la programación.', true);
        }
      } finally {
        unscheduleBtn.disabled = false;
      }
    });
  }

  deleteBtn.addEventListener('click', async () => {
    if (!state.currentSlug) return;
    const slug = state.currentSlug;
    if (!window.confirm(`¿Eliminar el post "${titleInput.value.trim() || slug}"?`)) {
      return;
    }
    const previousBuild = state.lastStatus ? state.lastStatus.build : null;
    deleteBtn.disabled = true;
    try {
      const result = await apiJson('/api/post/delete', {
        method: 'POST',
        body: { slug },
      });
      if (!result.ok) {
        setMessage((result.data && result.data.error) || 'No se pudo eliminar el post.', true);
        updateDeleteButton();
        return;
      }
      setDirty(false);
      await newPost();
      setMessage('Publicando…', false, true);
      showBuildingStatus();
      await refreshAfterChange(previousBuild);
    } catch (err) {
      if (err && err.message !== 'no autorizado') {
        setMessage('Error de red al eliminar.', true);
      }
    } finally {
      updateDeleteButton();
    }
  });

  // --- eventos del formulario ---------------------------------------------

  titleInput.addEventListener('input', () => {
    if (!state.slugTouched) {
      slugInput.value = slugify(titleInput.value);
    }
    setDirty(true);
  });
  slugInput.addEventListener('input', () => {
    state.slugTouched = true;
    setDirty(true);
  });
  dateInput.addEventListener('input', () => setDirty(true));
  langInput.addEventListener('change', () => {
    syncTranslationField();
    setDirty(true);
  });
  translationOfInput.addEventListener('input', () => setDirty(true));
  descriptionInput.addEventListener('input', () => setDirty(true));
  coverInput.addEventListener('input', () => {
    refreshCoverPreview();
    setDirty(true);
  });
  tagsInput.addEventListener('input', () => setDirty(true));
  draftInput.addEventListener('change', () => setDirty(true));
  bodyInput.addEventListener('input', () => setDirty(true));

  for (const field of [
    titleInput,
    descriptionInput,
    dateInput,
    langInput,
    tagsInput,
    draftInput,
    coverInput,
    bodyInput,
  ]) {
    field.addEventListener('input', schedulePreview);
    field.addEventListener('change', schedulePreview);
  }

  function wireMarkdownToolbar(toolbar, target) {
    if (!toolbar) return;
    toolbar.addEventListener('mousedown', (event) => {
      const el = event.target;
      if (el && typeof el.closest === 'function' && el.closest('button')) {
        event.preventDefault();
      }
    });
    toolbar.addEventListener('click', (event) => {
      const el = event.target;
      const button =
        el && typeof el.closest === 'function' ? el.closest('button[data-md-action]') : null;
      if (!button || !toolbar.contains(button)) return;
      event.preventDefault();
      applyMarkdownAction(target, button.getAttribute('data-md-action'));
    });
  }

  wireMarkdownToolbar(mdToolbar, bodyInput);
  wireMarkdownToolbar(notesToolbar, notesInput);
  wireMarkdownToolbar(zToolbar, zBodyInput);

  bodyInput.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 'b') {
      event.preventDefault();
      applyMarkdownAction(bodyInput, 'bold');
    } else if (key === 'i') {
      event.preventDefault();
      applyMarkdownAction(bodyInput, 'italic');
    }
  });

  if (notesInput) {
    notesInput.addEventListener('input', () => {
      markResearchEdited(false);
    });
    notesInput.addEventListener('keydown', (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'b') {
        event.preventDefault();
        applyMarkdownAction(notesInput, 'bold');
      } else if (key === 'i') {
        event.preventDefault();
        applyMarkdownAction(notesInput, 'italic');
      }
    });
  }

  if (notesSaveBtn) {
    notesSaveBtn.addEventListener('click', () => {
      saveNotesNow();
    });
  }

  if (zTitleInput) {
    zTitleInput.addEventListener('input', () => markZettelEdited(false));
  }

  if (zBodyInput) {
    zBodyInput.addEventListener('input', () => markZettelEdited(false));
    zBodyInput.addEventListener('keydown', (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'b') {
        event.preventDefault();
        applyMarkdownAction(zBodyInput, 'bold');
      } else if (key === 'i') {
        event.preventDefault();
        applyMarkdownAction(zBodyInput, 'italic');
      }
    });
  }

  if (zSaveBtn) {
    zSaveBtn.addEventListener('click', () => {
      saveZettelNow();
    });
  }

  if (zettelForm) {
    zettelForm.addEventListener('submit', (event) => {
      event.preventDefault();
      saveZettelNow();
    });
  }

  if (zNewBtn) {
    zNewBtn.addEventListener('click', () => {
      newZettel();
    });
  }

  if (zSearch) {
    zSearch.addEventListener('input', () => {
      state.zettelSearch = zSearch.value;
      if (state.zettelSearchTimer) {
        window.clearTimeout(state.zettelSearchTimer);
      }
      state.zettelSearchTimer = window.setTimeout(() => {
        state.zettelSearchTimer = null;
        loadZettels();
      }, ZETTEL_SEARCH_DEBOUNCE_MS);
    });
  }

  if (zDeleteBtn) {
    zDeleteBtn.addEventListener('click', async () => {
      if (state.zettelId == null) return;
      if (state.zettelSaving && state.zettelSavePromise) {
        try {
          await state.zettelSavePromise;
        } catch (err) {
          // continuar con el borrado aunque falle el guardado pendiente
        }
      }
      if (state.zettelId == null) return;
      const id = state.zettelId;
      const title = zTitleInput.value.trim() || 'esta nota';
      if (!window.confirm(`¿Eliminar la nota "${title}"?`)) return;
      clearZettelDebounce();
      state.zettelVersion += 1;
      state.zettelEditorToken += 1;
      zDeleteBtn.disabled = true;
      try {
        const result = await apiJson('/api/zettel/delete', {
          method: 'POST',
          body: { id },
        });
        if (!result.ok) {
          const msg =
            (result.data && result.data.error) || 'No se pudo eliminar la nota.';
          setZettelStatus(`Error: ${msg}`, true);
          return;
        }
        clearZettelEditor();
        await loadZettels();
      } catch (err) {
        if (err && err.message !== 'no autorizado') {
          setZettelStatus('Error: error de red al eliminar la nota.', true);
        }
      } finally {
        zDeleteBtn.disabled = false;
      }
    });
  }

  if (sourceForm) {
    sourceForm.addEventListener('submit', (event) => {
      event.preventDefault();
      if (researchState.locked || !state.currentSlug) return;
      if (sourceError) {
        sourceError.hidden = true;
        sourceError.textContent = '';
      }
      const title = sourceTitleInput.value.trim();
      if (!title) {
        if (sourceError) {
          sourceError.textContent = 'El título es obligatorio.';
          sourceError.hidden = false;
        }
        sourceTitleInput.focus();
        return;
      }
      const kindValue = sourceKindSelect.value;
      const statusValue = sourceStatusSelect.value;
      const fields = {
        kind: Object.prototype.hasOwnProperty.call(RESEARCH_KINDS, kindValue) ? kindValue : 'web',
        title,
        authors: sourceAuthorsInput.value.trim(),
        year: sourceYearInput.value.trim(),
        url: sourceUrlInput.value.trim(),
        status: Object.prototype.hasOwnProperty.call(RESEARCH_STATUSES, statusValue)
          ? statusValue
          : 'por_leer',
        quote: sourceQuoteInput.value.trim(),
        annotation: sourceAnnotationInput.value.trim(),
      };
      if (researchState.editingId !== null) {
        const index = researchState.sources.findIndex(
          (item) => item.id === researchState.editingId
        );
        if (index !== -1) {
          const existing = researchState.sources[index];
          const accessedOn =
            typeof existing.accessed_on === 'string' ? existing.accessed_on : todayISO();
          researchState.sources[index] = Object.assign({}, existing, fields, {
            accessed_on: accessedOn,
          });
        } else {
          const tempId = researchState.nextTempId;
          researchState.nextTempId -= 1;
          researchState.sources.push(
            Object.assign({ id: tempId, accessed_on: todayISO() }, fields)
          );
        }
      } else {
        const tempId = researchState.nextTempId;
        researchState.nextTempId -= 1;
        researchState.sources.push(Object.assign({ id: tempId, accessed_on: todayISO() }, fields));
      }
      resetSourceForm();
      renderSources();
      markResearchEdited(true);
    });
  }

  if (sourceCancelBtn) {
    sourceCancelBtn.addEventListener('click', () => {
      resetSourceForm();
      if (sourceTitleInput) sourceTitleInput.focus();
    });
  }

  if (tabBtnPost) {
    tabBtnPost.addEventListener('click', () => selectTab('post'));
  }
  if (tabBtnResearch) {
    tabBtnResearch.addEventListener('click', () => selectTab('research'));
  }
  if (tabBtnZettel) {
    tabBtnZettel.addEventListener('click', () => selectTab('zettel'));
  }

  coverUploadBtn.addEventListener('click', () => {
    coverFileInput.click();
  });

  coverFileInput.addEventListener('change', async () => {
    const file = coverFileInput.files && coverFileInput.files[0];
    if (!file) return;
    const error = validateImageFile(file, COVER_TYPES, 'portada');
    if (error) {
      setMessage(error, true);
      coverFileInput.value = '';
      return;
    }
    coverUploadBtn.disabled = true;
    setMessage('Subiendo…');
    try {
      const data = await uploadImageFile(file);
      if (!data) return;
      coverInput.value = data.url;
      refreshCoverPreview();
      renderPreviewNow();
      setDirty(true);
      await loadUploads();
      setMessage(`Portada subida: ${data.name}`);
    } finally {
      coverUploadBtn.disabled = false;
      coverFileInput.value = '';
    }
  });

  coverClearBtn.addEventListener('click', () => {
    coverInput.value = '';
    refreshCoverPreview();
    renderPreviewNow();
    setDirty(true);
  });

  openImageBtn.addEventListener('click', () => {
    imagePanel.hidden = false;
    imageFileInput.focus();
  });

  cancelImageBtn.addEventListener('click', () => {
    resetImagePanel();
    openImageBtn.focus();
  });

  insertImageBtn.addEventListener('click', async () => {
    const file = imageFileInput.files && imageFileInput.files[0];
    const typedUrl = imageUrlInput.value.trim();
    const alt = imageAltInput.value.trim().replace(/"/g, "'");
    const caption = imageCaptionInput.value.trim().replace(/"/g, "'");
    let url = '';
    if (file) {
      const error = validateImageFile(file, IMAGE_TYPES, 'cuerpo');
      if (error) {
        setMessage(error, true);
        return;
      }
      insertImageBtn.disabled = true;
      setMessage('Subiendo…');
      try {
        const data = await uploadImageFile(file);
        if (!data) return;
        url = data.url;
        await loadUploads();
      } finally {
        insertImageBtn.disabled = false;
      }
    } else if (typedUrl) {
      if (!/^\/uploads\/[^\s"'()]+$/.test(typedUrl)) {
        setMessage('La URL debe empezar por /uploads/.', true);
        return;
      }
      url = typedUrl;
    } else {
      setMessage('Elige una imagen o escribe una URL /uploads/...', true);
      return;
    }
    const markdown = caption ? `![${alt}](${url} "${caption}")` : `![${alt}](${url})`;
    insertImageMarkdown(markdown);
    resetImagePanel();
    setMessage(`Imagen insertada: ${url}`);
  });

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      if (editorView.hidden) return;
      event.preventDefault();
      const target = event.target;
      let context = state.activeTab;
      if (
        panelZettel &&
        target &&
        typeof panelZettel.contains === 'function' &&
        panelZettel.contains(target)
      ) {
        context = 'zettel';
      } else if (
        panelResearch &&
        target &&
        typeof panelResearch.contains === 'function' &&
        panelResearch.contains(target)
      ) {
        context = 'research';
      } else if (
        postForm &&
        target &&
        typeof postForm.contains === 'function' &&
        postForm.contains(target)
      ) {
        context = 'post';
      }
      if (context === 'zettel') {
        saveZettelNow();
        return;
      }
      if (context === 'research') {
        if (!researchState.locked && state.currentSlug) {
          saveNotesNow();
        }
        return;
      }
      if (!state.saving) {
        if (typeof postForm.requestSubmit === 'function') {
          postForm.requestSubmit();
        } else {
          postForm.dispatchEvent(new Event('submit', { cancelable: true }));
        }
      }
    }
  });

  window.addEventListener('beforeunload', (event) => {
    if (state.dirty || state.researchDirty || state.zettelDirty) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  selectTab('post');
  loadResearch(null);
  renderLinkedZettels();
  renderZettelRelations(null);
  updateZettelDeleteButton();
  showZettelEditor(false);
  renderPostStateBadge();
  updateScheduleControls();
  updatePublishNote();

  // --- arranque ------------------------------------------------------------

  async function init() {
    renderStatus(null);
    try {
      const result = await apiFetch('/api/session');
      if (result.ok) {
        await showEditor();
        await loadPosts();
        await loadUploads();
        await loadPostIfAnyOrNew();
        const status = await fetchStatus();
        if (status && status.status === 'building') {
          pollStatus(status.build, false);
        }
      } else {
        showLogin('');
      }
    } catch (err) {
      showLogin('No se pudo conectar con el editor.');
    }
  }

  init();
})();
