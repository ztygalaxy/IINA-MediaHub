function showEditor(f, dialog) {
  const box = dialog.querySelector('.edit-area');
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
  category.onchange = () =>
    send('item-category', { paths: groupFor(f).map((x) => x.path), category: category.value });
  const name = field('显示片名', pretty(f)),
    year = field('年份', releaseYear(f)),
    description = field('自定义简介', m.overview, 'textarea', 'whole');
  year.maxLength = 4;
  year.pattern = '[0-9]{4}';
  const actions = el('div', 'row');
  actions.append(
    textButton(
      tr('保存'),
      () => {
        if (year.reportValidity())
          send('save-local-meta', {
            path,
            title: name.value,
            year: year.value,
            overview: description.value,
          });
      },
      '',
    ),
    textButton(tr('恢复 TMDB 资料'), () => send('reset-local-meta', { path })),
  );
  box.append(form, actions, el('h3', '', tr('重新匹配 TMDB 影片')));
  const search = el('div', 'row'),
    q = el('input'),
    results = el('div', 'candidates'),
    note = el('p', 'small-note', tr('匹配结果会显示在这里。'));
  q.placeholder = tr('搜索 TMDB 片名');
  q.value = pretty(f);
  function submit() {
    const query = q.value.trim();
    if (!hasKey) {
      note.textContent = tr('请在媒体库设置中填写 TMDB 密钥后再搜索。');
      return;
    }
    if (!query) return;
    matching = { path, query, results, note };
    note.textContent = tr('正在搜索 TMDB…');
    results.replaceChildren();
    send('search-candidates', { path, query });
  }
  q.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) submit();
  };
  search.append(q, textButton(tr('搜索'), submit));
  box.append(search);
  if (f.parentTitle && f.parentTitle !== q.value)
    box.append(
      textButton(
        tr('↳ 用文件夹名搜索　') + f.parentTitle,
        () => {
          q.value = f.parentTitle;
          submit();
        },
        'secondary sm',
      ),
    );
  box.append(note, results);
  box.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
function showCandidates({ path, query, results, error }) {
  if (path !== openedPath || path !== matching?.path || query !== matching.query) return;
  const { note, results: container } = matching;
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
        () => {
          note.textContent = tr('正在保存匹配结果…');
          for (const b of container.querySelectorAll('button')) b.disabled = true;
          send('apply-candidate', { path, id: m.id });
        },
        'secondary sm',
      ),
    );
    container.append(row);
  }
}
