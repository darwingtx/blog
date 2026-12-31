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

    let html = '';
    if (data.draft) {
      html += '<div class="pv-draft">Borrador · no visible en el sitio</div>';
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

  const state = {
    posts: [],
    currentSlug: null,
    extraLines: [],
    slugTouched: false,
    dirty: false,
    pollTimer: null,
    pollAttempts: 0,
    pollGeneration: 0,
    lastStatus: null,
    saving: false,
    previewTimer: null,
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

  function insertImageMarkdown(markdown) {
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
  }

  // --- toolbar Markdown ----------------------------------------------------

  function getBodySelection() {
    const value = bodyInput.value;
    const start = typeof bodyInput.selectionStart === 'number' ? bodyInput.selectionStart : value.length;
    const end = typeof bodyInput.selectionEnd === 'number' ? bodyInput.selectionEnd : start;
    return { value, start, end, selected: value.slice(start, end) };
  }

  function applyBodyReplacement(start, end, inserted, relSelStart, relSelEnd) {
    const value = bodyInput.value;
    const relStart = typeof relSelStart === 'number' ? relSelStart : inserted.length;
    const relEnd = typeof relSelEnd === 'number' ? relSelEnd : relStart;
    bodyInput.value = value.slice(0, start) + inserted + value.slice(end);
    bodyInput.focus();
    bodyInput.setSelectionRange(start + relStart, start + relEnd);
    bodyInput.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function wrapInline(marker, placeholder) {
    const { start, end, selected } = getBodySelection();
    const content = selected || placeholder;
    const inserted = marker + content + marker;
    applyBodyReplacement(start, end, inserted, marker.length, marker.length + content.length);
  }

  function applyHeading(level) {
    const marker = '#'.repeat(level) + ' ';
    const { value, start, end } = getBodySelection();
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
      applyBodyReplacement(lineStart, lineEnd, inserted, marker.length, marker.length + placeholder.length);
      return;
    }
    const transformed = block
      .split('\n')
      .map((line) => marker + line.replace(/^[ \t]*#{1,6}[ \t]+/, ''))
      .join('\n');
    if (!hasSelection) {
      const offset = start - lineStart;
      const caret = Math.max(0, Math.min(transformed.length, offset + transformed.length - block.length));
      applyBodyReplacement(lineStart, lineEnd, transformed, caret, caret);
    } else {
      applyBodyReplacement(lineStart, lineEnd, transformed, 0, transformed.length);
    }
  }

  function applyLinePrefix(prefixForIndex, placeholder) {
    const { value, start, end } = getBodySelection();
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
        applyBodyReplacement(lineStart, lineEnd, inserted, prefix.length, prefix.length + placeholder.length);
        return;
      }
      const inserted = prefix + line;
      const caret = Math.min(inserted.length, start - lineStart + prefix.length);
      applyBodyReplacement(lineStart, lineEnd, inserted, caret, caret);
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
    applyBodyReplacement(lineStart, lineEnd, transformed, 0, transformed.length);
  }

  function insertBlock(core, innerStart, innerEnd) {
    const { value, start, end } = getBodySelection();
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
    applyBodyReplacement(start, end, inserted, base + relStart, base + relEnd);
  }

  function insertCodeBlock() {
    const { selected } = getBodySelection();
    const content = selected || 'código';
    const core = '```\n' + content + '\n```';
    insertBlock(core, 4, 4 + content.length);
  }

  function insertLink() {
    const { start, end, selected } = getBodySelection();
    const placeholder = 'texto';
    if (selected) {
      const inserted = `[${selected}](https://)`;
      const urlStart = 1 + selected.length + 2;
      applyBodyReplacement(start, end, inserted, urlStart, urlStart + 'https://'.length);
    } else {
      const inserted = `[${placeholder}](https://)`;
      applyBodyReplacement(start, end, inserted, 1, 1 + placeholder.length);
    }
  }

  function insertSeparator() {
    insertBlock('---', 3, 3);
  }

  function applyMarkdownAction(action) {
    switch (action) {
      case 'h2':
        applyHeading(2);
        break;
      case 'h3':
        applyHeading(3);
        break;
      case 'bold':
        wrapInline('**', 'texto');
        break;
      case 'italic':
        wrapInline('*', 'texto');
        break;
      case 'strike':
        wrapInline('~~', 'texto');
        break;
      case 'ul':
        applyLinePrefix('- ', 'texto');
        break;
      case 'ol':
        applyLinePrefix((index) => `${index + 1}. `, 'texto');
        break;
      case 'quote':
        applyLinePrefix('> ', 'texto');
        break;
      case 'code':
        wrapInline('`', 'código');
        break;
      case 'codeblock':
        insertCodeBlock();
        break;
      case 'link':
        insertLink();
        break;
      case 'hr':
        insertSeparator();
        break;
      default:
        break;
    }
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
      button.appendChild(meta);

      button.addEventListener('click', () => {
        if (state.dirty && !window.confirm('Hay cambios sin guardar. ¿Descartarlos?')) {
          return;
        }
        loadPost(post.slug);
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
  }

  async function loadPost(slug) {
    const result = await apiJson(`/api/post?slug=${encodeURIComponent(slug)}`);
    if (!result.ok) {
      window.alert((result.data && result.data.error) || 'No se pudo cargar el post.');
      return;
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
    renderPostList();
    setDirty(false);
    renderPreviewNow();
  }

  function newPost() {
    if (state.dirty && !window.confirm('Hay cambios sin guardar. ¿Descartarlos?')) {
      return;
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
    renderPostList();
    setDirty(false);
    renderPreviewNow();
    titleInput.focus();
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
      newPost();
    }
  }

  logoutBtn.addEventListener('click', async () => {
    if (state.dirty && !window.confirm('Hay cambios sin guardar. ¿Salir de todos modos?')) {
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

    const title = titleInput.value.trim();
    const slug = slugInput.value.trim();
    const description = descriptionInput.value.trim();
    const date = dateInput.value;

    if (!title) {
      setMessage('El título es obligatorio.', true);
      titleInput.focus();
      return;
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      setMessage('Slug inválido: usa minúsculas, números y guiones.', true);
      slugInput.focus();
      return;
    }
    if (!date) {
      setMessage('La fecha es obligatoria.', true);
      dateInput.focus();
      return;
    }
    if (!description) {
      setMessage('La descripción es obligatoria.', true);
      descriptionInput.focus();
      return;
    }
    if (description.length > 200) {
      setMessage('La descripción admite como máximo 200 caracteres.', true);
      descriptionInput.focus();
      return;
    }
    const lang = langInput.value === 'en' ? 'en' : 'es';
    const translationOf = lang === 'en' ? translationOfInput.value.trim() : '';
    if (translationOf && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(translationOf)) {
      setMessage('Traducción de: usa un slug válido en minúsculas, números y guiones.', true);
      translationOfInput.focus();
      return;
    }

    const raw = buildRaw();
    const previousBuild = state.lastStatus ? state.lastStatus.build : null;
    state.saving = true;
    saveBtn.disabled = true;
    setMessage('Guardando…');

    try {
      const result = await apiJson('/api/post', {
        method: 'PUT',
        body: { slug, raw },
      });
      if (!result.ok) {
        setMessage((result.data && result.data.error) || 'No se pudo guardar el post.', true);
        return;
      }
      setDirty(false);
      state.currentSlug = result.data.slug || slug;
      state.slugTouched = true;
      refreshCoverPreview();
      updateDeleteButton();
      setMessage('Publicando…', false, true);
      showBuildingStatus();
      await loadUploads();
      await refreshAfterChange(previousBuild);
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
    const previousBuild = state.lastStatus ? state.lastStatus.build : null;
    publishBtn.disabled = true;
    setMessage('Publicando…', false, true);
    showBuildingStatus();
    try {
      const result = await apiJson('/api/publish', { method: 'POST', body: {} });
      if (!result.ok) {
        setMessage((result.data && result.data.error) || 'No se pudo publicar.', true);
        renderStatus(state.lastStatus);
        return;
      }
      setMessage('Publicando…', false, true);
      pollStatus(previousBuild);
    } catch (err) {
      if (err && err.message !== 'no autorizado') {
        setMessage('Error de red al publicar.', true);
        renderStatus(state.lastStatus);
      }
    } finally {
      publishBtn.disabled = false;
    }
  });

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
      newPost();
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

  if (mdToolbar) {
    mdToolbar.addEventListener('mousedown', (event) => {
      const target = event.target;
      if (target && typeof target.closest === 'function' && target.closest('button')) {
        event.preventDefault();
      }
    });
    mdToolbar.addEventListener('click', (event) => {
      const target = event.target;
      const button = target && typeof target.closest === 'function' ? target.closest('button[data-md-action]') : null;
      if (!button || !mdToolbar.contains(button)) return;
      event.preventDefault();
      applyMarkdownAction(button.getAttribute('data-md-action'));
    });
  }

  bodyInput.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 'b') {
      event.preventDefault();
      applyMarkdownAction('bold');
    } else if (key === 'i') {
      event.preventDefault();
      applyMarkdownAction('italic');
    }
  });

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
    if (state.dirty) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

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
