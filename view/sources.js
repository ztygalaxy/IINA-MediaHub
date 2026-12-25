let sourceSignature = '', matchingSource = false;
const sourceRows = new Map();
function setSourceBusy(matching = matchingSource) {
  if ((matching || busy || loadingMeta) && $('source-preview').hidden === false) clearSourceReview();
  matchingSource = matching;
  $('source-controls').disabled = matching || busy || loadingMeta || !!refreshBase || !$('adult-matching').checked;
}
function clearSourceReview() {
  const preview = $('source-preview');
  preview.hidden = true;
  preview.replaceChildren();
  if (preview.parentElement !== $('source-controls')) $('source-controls').append(preview);
  $('source-note').textContent = '';
}
function bindSources() {
  $('adult-matching').onchange = ({ target }) => {
    clearSourceReview();
    setSourceBusy();
    send('adult-matching', { on: target.checked });
  };
  $('source-add').onclick = () => send('source-folder');
}
function renderSources({ folders = {}, adultMatching = false, provider, busy: running } = {}) {
  $('adult-matching').checked = adultMatching;
  setSourceBusy(!!running);
  const signature = JSON.stringify([uiLocale, adultMatching, provider, folders]);
  if (signature === sourceSignature) return;
  sourceSignature = signature;
  clearSourceReview();
  sourceRows.clear();
  $('source-list').replaceChildren();
  if (!adultMatching) return;
  for (const [folder, id] of Object.entries(folders)) {
    const row = el('div', 'excluded-path'), name = el('span', '', folder);
    const actions = el('div', 'row');
    row.append(name, actions);
    if (id === provider) actions.append(textButton(tr('手动匹配'), () => {
      clearSourceReview();
      send('source-review', { folder });
    }, 'secondary sm'));
    else name.append(el('small', '', tr('仅本地 NFO')));
    actions.append(textButton(tr('移除规则'), () => {
      if (confirm(tr('移除这条规则？影片文件夹会保留，并改用上级规则或默认的 TMDB 查询。')))
        send('source-folder', { remove: folder });
    }, 'secondary sm'));
    sourceRows.set(folder, row);
    $('source-list').append(row);
  }
}
function sourceRetryText(seconds) {
  return tr('请求受限（429），等待 {n} 秒后自动重试').replace('{n}', seconds);
}
function sourceBreakdown(total, groups) {
  const rows = [
    [tr('匹配成功'), groups.matched],
    [tr('未找到'), groups.missed],
    [tr('限流（429）'), groups.limited],
    [tr('查询失败'), groups.failed],
    [tr('未执行'), groups.unattempted],
  ].filter(([, codes]) => codes.length);
  const details = el('details', 'source-breakdown');
  const summary = [tr('共 {n} 项').replace('{n}', total), ...rows.map(([name, codes]) => name + ' ' + codes.length)];
  const warning = groups.limited.length || groups.failed.length || groups.unattempted.length;
  details.append(el('summary', warning ? 'notice' : '', summary.join(' · ')));
  for (const [name, codes] of rows) {
    const line = el('div');
    line.append(el('b', '', name), el('div', '', codes.join(english() ? ', ' : '、')));
    details.append(line);
  }
  return details;
}
function renderSourceMatch({ folder, scanning, current, total, retrySeconds, groups, scanFailed }) {
  if (!$('adult-matching').checked) return;
  if (!folder && groups) {
    $('source-note').replaceChildren(sourceBreakdown(total, groups));
    return;
  }
  const row = sourceRows.get(folder);
  if (!row) return;
  let feedback = row.querySelector('.source-feedback');
  if (!feedback) {
    feedback = el('div', 'source-feedback');
    const label = el('div'), meter = el('progress', 'settings-meter');
    label.setAttribute('role', 'status');
    feedback.append(label, meter);
    row.append(feedback);
  }
  const [label, meter] = feedback.children;
  const running = scanning || current !== undefined;
  label.classList.toggle('notice', !!scanFailed);
  if (scanning) label.textContent = tr('正在扫描此文件夹…');
  else if (scanFailed) label.textContent = tr('未能刷新此文件夹。请检查磁盘连接和访问权限，再刷新片库。');
  else if (!total) label.textContent = tr('没有可匹配的番号。');
  else if (running) label.textContent = (retrySeconds ? sourceRetryText(retrySeconds) : tr('正在按番号匹配…')) +
    ' ' + current + ' / ' + total;
  else label.replaceChildren(sourceBreakdown(total, groups));
  meter.hidden = !running;
  if (running) {
    meter.setAttribute('aria-label', label.textContent);
    if (total > 1) {
      meter.max = total;
      meter.value = current;
    } else meter.removeAttribute('value');
  }
}
function showSourceReview({ folder, codes, cached = [] }) {
  const row = sourceRows.get(folder);
  if (!row || !$('adult-matching').checked || matchingSource) return;
  clearSourceReview();
  if (!codes.length && !cached.length) return renderSourceMatch({ folder, total: 0 });
  row.querySelector('.source-feedback')?.remove();
  const preview = $('source-preview'), limit = 160;
  row.append(preview);
  const omitted = new Set();
  const include = el('input'), option = el('label', 'source-include');
  include.type = 'checkbox';
  include.onchange = () => showBatch(0);
  option.append(include, tr('同时重查资料完整的影片（{n}）').replace('{n}', cached.length));
  function showBatch(page) {
    const all = include.checked ? codes.concat(cached) : codes;
    const pages = Math.ceil(all.length / limit);
    const list = el('div', 'source-codes'), actions = el('div', 'row');
    const selected = new Set(all.slice(page * limit, (page + 1) * limit).filter(code => !omitted.has(code)));
    const match = textButton('', () => {
      send('source-match', { folder, codes: [...selected], includeCached: include.checked });
      clearSourceReview();
    }, 'sm');
    function update() {
      match.textContent = tr('联网匹配') + ' (' + selected.size + ')';
      match.disabled = !selected.size;
    }
    for (const code of selected) {
      const chip = textButton(code + '  ×', () => {
        selected.delete(code);
        omitted.add(code);
        chip.remove();
        update();
      }, 'secondary sm');
      chip.title = tr('移除') + ' ' + code;
      chip.setAttribute('aria-label', chip.title);
      list.append(chip);
    }
    update();
    actions.append(match, textButton(tr('取消'), clearSourceReview, 'secondary sm'));
    if (pages > 1) {
      const prev = textButton(tr('上一批'), () => showBatch(page - 1), 'secondary sm');
      const next = textButton(tr('下一批'), () => showBatch(page + 1), 'secondary sm');
      prev.disabled = !page;
      next.disabled = page + 1 === pages;
      actions.append(prev, el('small', '', (page + 1) + ' / ' + pages), next);
    }
    preview.replaceChildren(el('p', '', all.length
      ? tr('只向 R18.dev 发送以下番号及对应的内容 ID。移除条目不影响下次自动匹配。')
      : tr('资料已完整，无需联网匹配。')));
    if (cached.length) preview.append(option);
    if (all.length) preview.append(list);
    preview.append(actions);
    preview.hidden = false;
    preview.scrollIntoView({ block: 'nearest' });
  }
  showBatch(0);
}
