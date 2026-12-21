let editorSession = null;
let searchSequence = 0;
function confirmManualEdits(key, rematch, proceed) {
  const session = editorSession;
  const saved = manualMeta[key];
  const fields = { title: tr('显示片名'), year: tr('年份'), overview: tr('自定义简介') };
  const labels = Object.keys(fields).filter((name) => saved?.[name]).map((name) => fields[name]);
  if (!labels.length) {
    if (rematch) proceed();
    return;
  }
  const prompt = $('manual-edits');
  if (prompt.open) return;
  const local = key.startsWith('source:');
  $('manual-heading').textContent = rematch ? tr('重新匹配时保留手动资料？') :
    tr(local ? '恢复资料源信息？' : '恢复 TMDB 资料？');
  prompt.querySelector('[value="replace"]').textContent = tr(local ? '恢复资料源信息' : '使用 TMDB 资料');
  $('manual-fields').replaceChildren(
    el('span', 'small-note', tr(local ? '将替换以下手动字段' : '使用 TMDB 资料将替换以下手动字段')),
    el('div', '', labels.join(' · ')),
  );
  prompt.querySelector('[value="cancel"]').hidden = !rematch;
  prompt.returnValue = '';
  prompt.onclose = () => {
    if (editorSession !== session) return;
    if (prompt.returnValue === 'replace') proceed(saved);
    else if (rematch && prompt.returnValue === 'keep') proceed();
  };
  prompt.showModal();
}
function guardEdits(proceed) {
  if (editorSession?.pending) return;
  if (!editorSession?.dirty()) return proceed();
  const prompt = $('discard-edits');
  if (prompt.open) return;
  prompt.returnValue = '';
  prompt.onclose = () => {
    if (prompt.returnValue === 'discard') proceed();
  };
  prompt.showModal();
}
function editChanges(fields, original) {
  const changes = {};
  for (const [key, field] of Object.entries(fields)) {
    if (field.value !== original[key]) changes[key] = field.value;
  }
  return changes;
}
function showEditor(f, dialog) {
  const box = dialog.querySelector('.edit-area');
  const reveal = () => box.scrollIntoView({ block: 'start', behavior: 'smooth' });
  if (!box.hidden) return reveal();
  box.hidden = false;
  box.replaceChildren();
  const m = effective(f),
    path = f.path;
  box.append(
    el('h3', '', tr('编辑资料')),
    el('p', 'small-note', tr('修改仅保存在本机，视频文件名保持不变。')),
  );
  const form = el('div', 'edit-fields');
  function field(label, value, tag = 'input', style = '') {
    const wrap = el('label', style, tr(label)),
      input = el(tag);
    input.value = value || '';
    wrap.append(input);
    form.append(wrap);
    return input;
  }
  const category = field('所属分类', '', 'select', 'edit-category');
  for (const c of categories) category.append(new Option(categoryName(c), c.id));
  category.value = f.category;
  const name = field('显示片名', pretty(f)),
    year = field('年份', releaseYear(f)),
    description = field('自定义简介', m.overview, 'textarea', 'whole');
  year.maxLength = 4;
  year.pattern = '[0-9]{4}';
  const fields = { category, title: name, year, overview: description };
  const original = Object.fromEntries(Object.entries(fields).map(([key, input]) => [key, input.value]));
  const changes = () => editChanges(fields, original);
  const actions = el('div', 'row'), error = el('p', 'notice');
  error.setAttribute('role', 'alert');
  const session = {
    dirty: () => Object.keys(changes()).length > 0,
    pending: false,
    setPending(value, message = '') {
      session.pending = value;
      box.inert = value;
      error.textContent = message;
    },
    submit(event, data) {
      if (session.pending) return;
      session.setPending(true);
      send(event, { path, mediaKey: f.mediaKey, ...data });
    },
  };
  editorSession = session;
  function cancel() {
    const current = items.find((item) => item.path === path);
    if (!current) return dismissDetail();
    openDetail(current, { season: selectedSeason });
    $('overlay').querySelector('.detail-edit').focus({ preventScroll: true });
  }
  const restore = textButton(tr(f.sourceId ? '恢复资料源信息' : '恢复 TMDB 资料'), () => guardEdits(() =>
    confirmManualEdits(f.mediaKey, false, (replaceManual) =>
      session.submit('reset-local-meta', { replaceManual }))));
  restore.disabled = !manualMeta[f.mediaKey];
  actions.append(
    textButton(
      tr('保存'),
      () => {
        if (!year.reportValidity()) return;
        if (!session.dirty()) return cancel();
        session.submit('save-local-meta', changes());
      },
      '',
    ),
    textButton(tr('取消'), () => guardEdits(cancel)),
    restore,
  );
  box.append(form, error, actions);
  if (f.sourceId) return reveal();
  box.append(el('h3', '', tr('重新匹配 TMDB 影片')));
  const search = el('div', 'row'),
    q = el('input'),
    results = el('div', 'candidates'),
    note = el('p', 'small-note', tr('匹配结果会显示在这里。'));
  q.placeholder = tr('搜索 TMDB 片名');
  q.value = pretty(f);
  function invalidateSearch() {
    matching = null;
    results.replaceChildren();
    note.textContent = tr('匹配结果会显示在这里。');
  }
  q.oninput = invalidateSearch;
  function submit() {
    invalidateSearch();
    const query = q.value.trim();
    if (!hasKey) {
      note.textContent = tr('请在媒体库设置中填写 TMDB 密钥后再搜索。');
      return;
    }
    if (!query) return;
    const request = ++searchSequence;
    matching = { path, query, request, input: q, results, note, mediaKey: f.mediaKey };
    note.textContent = tr('正在搜索 TMDB…');
    send('search-candidates', { path, query, request });
  }
  q.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) submit();
  };
  search.append(q, textButton(tr('搜索'), submit));
  box.append(search);
  if (f.parentTitle && f.parentTitle !== q.value) {
    const folder = textButton(tr('↳ 用文件夹名搜索　') + f.parentTitle, () => {
      q.value = f.parentTitle;
      submit();
    }, 'secondary sm folder-search');
    folder.title = folder.textContent;
    box.append(folder);
  }
  box.append(note, results);
  reveal();
}
function showCandidates({ path, query, request, results, error }) {
  const search = matching;
  const current = () => search && search === matching && path === openedPath && path === search.path &&
    request === search.request && query === search.query && query === search.input.value.trim();
  if (!current()) return;
  const { note, results: container } = search;
  note.textContent =
    error ||
    (results.length
      ? results.length + tr(' 个结果，请选取正确的影片。')
      : tr('没有匹配结果，请换个片名试试。'));
  container.replaceChildren();
  for (const m of results) {
    const row = el('div', 'candidate'),
      copy = el('div');
    if (/^\/[a-zA-Z0-9_-]+\.(jpg|png|jpeg)$/i.test(m.posterPath)) {
      const img = el('img');
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.alt = '';
      img.src = 'https://image.tmdb.org/t/p/w92' + m.posterPath;
      row.append(img);
    }
    copy.append(
      el('b', '', m.title + ' · ' + (m.year || tr('年份未知'))),
      el('p', 'small-note', m.overview),
    );
    row.append(
      copy,
      textButton(
        tr('选择这部'),
        () => current() && guardEdits(() => confirmManualEdits(search.mediaKey, true, (replaceManual) => {
          if (!current()) return;
          note.textContent = tr('正在保存匹配结果…');
          editorSession.submit('apply-candidate', { id: m.id, replaceManual });
        })),
        'secondary sm',
      ),
    );
    container.append(row);
  }
}
