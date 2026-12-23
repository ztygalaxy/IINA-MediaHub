// WebKit's native Mac popup aligns the selected row over its control.
// Keep the select for its value, labels and change handlers, but anchor the list outside it.
function placeSelectMenu(menu, rect, viewportWidth, viewportHeight) {
  const gap = 6, margin = 8;
  const above = rect.top - gap - margin, below = viewportHeight - rect.bottom - gap - margin;
  const up = menu.offsetHeight > below && above > below;
  const maxHeight = Math.max(0, Math.floor(up ? above : below));
  // A vertical scrollbar can make the list wider once its height is limited.
  menu.style.maxHeight = maxHeight + 'px';
  menu.style.left = Math.max(margin, Math.min(rect.left, viewportWidth - margin - menu.offsetWidth)) + 'px';
  menu.style.top = (up ? rect.top - gap - menu.offsetHeight : rect.bottom + gap) + 'px';
}

function bindSelectMenus() {
  let active;
  function close(restoreFocus = false) {
    if (!active) return;
    const { select, menu, observer } = active;
    active = null;
    observer.disconnect();
    menu.remove();
    select.removeAttribute('aria-controls');
    select.setAttribute('aria-expanded', 'false');
    if (restoreFocus && select.isConnected) select.focus({ preventScroll: true });
  }
  function open(select) {
    close();
    if (select.matches(':disabled') || !select.options.length) return;
    const menu = el('div', 'tile-menu select-menu');
    menu.id = 'select-menu';
    menu.setAttribute('role', 'listbox');
    const label = select.labels?.[0];
    menu.setAttribute('aria-label', select.getAttribute('aria-label') || label?.firstChild?.textContent || '');
    for (const option of select.options) {
      if (option.disabled || option.hidden) continue;
      const row = button(option.text, () => {
        close(true);
        if (select.value === option.value || select.matches(':disabled') ||
            ![...select.options].some(o => o.value === option.value && !o.disabled)) return;
        select.value = option.value;
        select.dispatchEvent(new Event('input', { bubbles: true }));
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }, '', 'check', option.text);
      row.tabIndex = -1;
      row.title = option.text;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(option.selected));
      menu.append(row);
    }
    if (!menu.childElementCount) return;
    const rect = select.getBoundingClientRect();
    // Keep captions above narrow controls visible when the list opens upwards.
    const top = label ? Math.min(label.getBoundingClientRect().top, rect.top) : rect.top;
    menu.style.minWidth = Math.min(rect.width, innerWidth - 16) + 'px';
    (select.closest('dialog[open]') || document.body).append(menu);
    placeSelectMenu(menu, { top, bottom: rect.bottom, left: rect.left }, innerWidth, innerHeight);
    // A background scan can move the field or replace its options without resizing the window.
    const choices = () => JSON.stringify([...select.options].map(o => [o.value, o.text, o.disabled, o.hidden]));
    const original = choices(), value = select.value;
    const observer = new MutationObserver(() => {
      const box = select.getBoundingClientRect();
      if (select.disabled || box.left !== rect.left || box.top !== rect.top || box.width !== rect.width ||
          box.height !== rect.height || select.value !== value || choices() !== original) close();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ['hidden', 'disabled'] });
    active = { select, menu, observer };
    select.setAttribute('aria-expanded', 'true');
    select.setAttribute('aria-controls', menu.id);
    const selected = menu.querySelector('[aria-selected="true"]') || menu.firstElementChild;
    selected.focus({ preventScroll: true });
    if (selected.offsetTop + selected.offsetHeight > menu.clientHeight)
      menu.scrollTop = selected.offsetTop - (menu.clientHeight - selected.offsetHeight) / 2;
  }
  function outside(e) {
    if (active && e.target !== active.select && !active.menu.contains(e.target)) close();
  }
  for (const name of ['pointerdown', 'focusin', 'click']) document.addEventListener(name, outside, true);
  document.addEventListener('mousedown', e => {
    if (e.button === 0 && e.target.tagName === 'SELECT') e.preventDefault();
  }, true);
  document.addEventListener('click', e => {
    if (e.target.tagName !== 'SELECT') return;
    e.preventDefault();
    if (active?.select === e.target) close(true);
    else open(e.target);
  }, true);
  document.addEventListener('keydown', e => {
    if (e.target.tagName === 'SELECT' && [' ', 'Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
      open(e.target);
    } else if (active && active.menu.contains(e.target)) {
      const { menu } = active;
      if (e.key === 'Escape') close(true);
      else if (e.key === 'Tab') return close(true);
      else if (e.key === 'ArrowDown') (e.target.nextElementSibling || menu.firstElementChild).focus();
      else if (e.key === 'ArrowUp') (e.target.previousElementSibling || menu.lastElementChild).focus();
      else if (e.key === 'Home') menu.firstElementChild.focus();
      else if (e.key === 'End') menu.lastElementChild.focus();
      else return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  document.addEventListener('scroll', e => {
    if (active && !active.menu.contains(e.target)) close();
  }, true);
  for (const event of ['blur', 'resize']) window.addEventListener(event, () => close());
}
