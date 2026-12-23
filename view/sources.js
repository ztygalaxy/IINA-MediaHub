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
function renderSourceMatch({ folder, scanning, current, total, matched, failed, scanFailed }) {
  const row = sourceRows.get(folder);
  if (!row || !$('adult-matching').checked) return;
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
  label.classList.toggle('notice', !!(failed || scanFailed));
  if (scanning) label.textContent = tr('正在扫描此文件夹…');
  else if (scanFailed) label.textContent = tr('未能刷新此文件夹。请检查磁盘连接和访问权限，再刷新片库。');
  else if (!total) label.textContent = tr('没有可匹配的番号。');
  else if (running) label.textContent = tr('正在按番号匹配…') + ' ' + current + ' / ' + total;
  else label.textContent = tr('本次匹配') + ' ' + matched + ' / ' + total +
    (failed ? ' · ' + tr('部分查询失败，请稍后重试。') : '');
  meter.hidden = !running;
  if (running) {
    meter.setAttribute('aria-label', label.textContent);
    if (total > 1) {
      meter.max = total;
      meter.value = current;
    } else meter.removeAttribute('value');
  }
}
function showSourceReview({ folder, codes }) {
  const row = sourceRows.get(folder);
  if (!row || !$('adult-matching').checked || matchingSource) return;
  clearSourceReview();
  if (!codes.length) return renderSourceMatch({ folder, total: 0 });
  row.querySelector('.source-feedback')?.remove();
  const preview = $('source-preview'), limit = 160;
  row.append(preview);
  const pages = Math.ceil(codes.length / limit), omitted = new Set();
  function showBatch(page) {
    const list = el('div', 'source-codes'), actions = el('div', 'row');
    const selected = new Set(codes.slice(page * limit, (page + 1) * limit).filter(code => !omitted.has(code)));
    const match = textButton('', () => {
      send('source-match', { folder, codes: [...selected] });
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
    preview.replaceChildren(el('p', '', tr('只向 R18.dev 发送以下番号及对应的内容 ID。移除条目不影响下次自动匹配。')), list, actions);
    preview.hidden = false;
    preview.scrollIntoView({ block: 'nearest' });
  }
  showBatch(0);
}
