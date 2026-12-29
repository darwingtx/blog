'use strict';

(function () {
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
  const formMsg = $('form-msg');
  const stateLine = $('state-line');
  const deployLine = $('deploy-line');

  const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
  const COVER_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
  const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'];

  const state = {
    posts: [],
    currentSlug: null,
    currentSource: null,
    extraLines: [],
    slugTouched: false,
    dirty: false,
    pollTimer: null,
    pollAttempts: 0,
    lastStatus: null,
    saving: false,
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

  function normalizeTag(tag) {
    return String(tag)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function setMessage(text, isError) {
    formMsg.textContent = text || '';
    formMsg.classList.toggle('error', Boolean(isError));
  }

  function setDirty(value) {
    state.dirty = value;
  }

  function updateDeleteButton() {
    const isRepo = state.currentSource === 'repo';
    deleteBtn.disabled = !state.currentSlug || isRepo;
    deleteBtn.title = isRepo ? 'Los posts del repo se editan como copia en el editor' : '';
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
      if (post.source === 'repo') {
        const repoChip = document.createElement('span');
        repoChip.className = 'chip chip-repo';
        repoChip.textContent = 'del repo';
        meta.appendChild(repoChip);
      } else {
        const editorChip = document.createElement('span');
        editorChip.className = 'chip';
        editorChip.textContent = 'editor';
        meta.appendChild(editorChip);
      }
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
    const post = state.posts.find((item) => item.slug === slug);
    const parsed = parseRaw(result.data.raw || '');
    state.currentSlug = slug;
    state.currentSource = post ? post.source : 'editor';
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
  }

  function newPost() {
    if (state.dirty && !window.confirm('Hay cambios sin guardar. ¿Descartarlos?')) {
      return;
    }
    state.currentSlug = null;
    state.currentSource = null;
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
    titleInput.focus();
  }

  // --- estado / polling ----------------------------------------------------

  function stopPolling() {
    if (state.pollTimer) {
      window.clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
    state.pollAttempts = 0;
  }

  function renderStatus(data) {
    state.lastStatus = data;
    if (!data) {
      stateLine.textContent = 'Estado: —';
      deployLine.textContent = 'Último despliegue: —';
      return;
    }
    const status = data.status || '—';
    const errorText = data.error ? ` — ${data.error}` : '';
    stateLine.textContent = `Estado: ${status}${errorText}`;
    stateLine.title = data.current_build ? `Build actual: ${data.current_build}` : '';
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

  function pollStatus(previousBuild, requireNewBuild) {
    stopPolling();
    state.pollAttempts = 0;
    const waitForNew = requireNewBuild !== false;
    const tick = async () => {
      state.pollAttempts += 1;
      const data = await fetchStatus();
      if (!data) return;
      const settled = data.status === 'ok' || data.status === 'error';
      const isNewBuild = data.build !== previousBuild;
      if (settled && (!waitForNew || isNewBuild)) {
        stopPolling();
        return;
      }
      if (state.pollAttempts >= 90) {
        stopPolling();
        return;
      }
      state.pollTimer = window.setTimeout(tick, 2000);
    };
    state.pollTimer = window.setTimeout(tick, 2000);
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
      state.currentSource = 'editor';
      state.slugTouched = true;
      refreshCoverPreview();
      updateDeleteButton();
      setMessage(`Publicado: ${state.currentSlug} · ${timeNow()}`);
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
    setMessage('Publicando…');
    try {
      const result = await apiJson('/api/publish', { method: 'POST', body: {} });
      if (!result.ok) {
        setMessage((result.data && result.data.error) || 'No se pudo publicar.', true);
        return;
      }
      setMessage(`Publicando… · ${timeNow()}`);
      pollStatus(previousBuild);
    } catch (err) {
      if (err && err.message !== 'no autorizado') {
        setMessage('Error de red al publicar.', true);
      }
    } finally {
      publishBtn.disabled = false;
    }
  });

  deleteBtn.addEventListener('click', async () => {
    if (!state.currentSlug || state.currentSource === 'repo') return;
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
      setMessage(`Eliminado: ${slug} · ${timeNow()}`);
      newPost();
      setMessage(`Eliminado: ${slug} · ${timeNow()}`);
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
