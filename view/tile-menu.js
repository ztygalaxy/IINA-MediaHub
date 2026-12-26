let activeTileMenu = null;
function closeTileMenu(restoreFocus = false) {
  if (!activeTileMenu) return;
  const { card, layer } = activeTileMenu;
  activeTileMenu = null;
  layer.remove();
  if (restoreFocus && card.isConnected) card.focus({ preventScroll: true });
}

function placeTileMenu(panel, x, y) {
  const fit = (value, limit) => Math.max(8, Math.min(value, limit - 8)) + 'px';
  panel.style.left = fit(x, innerWidth - panel.offsetWidth);
  panel.style.top = fit(y, innerHeight - panel.offsetHeight);
}

function openTileMenu(card, x, y, keyboard) {
  closeTileMenu();
  const layer = el('div', 'tile-menu-layer');
  function panel(label) {
    const menu = el('div', 'tile-menu');
    menu.tabIndex = -1;
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', label);
    layer.append(menu);
    return menu;
  }
  const main = panel(pretty(card._file)), choices = panel(tr('调整分类'));
  function entry(label, glyph, run, role = 'menuitem') {
    const item = button(label, run, '', glyph, label);
    item.setAttribute('role', role);
    item.tabIndex = -1;
    return item;
  }
  const change = entry(tr('调整分类'), 'grid', () => expand(true));
  change.setAttribute('aria-haspopup', 'menu');
  change.append(icon('next'));
  const filmSet = card._file.movieSet;
  if (filmSet) {
    main.append(
      entry(tr('打开合集'), 'collection', () => { closeTileMenu(); enterCollection(filmSet); }),
      change,
      entry(tr('编辑合集'), 'edit', () => { closeTileMenu(true); editCollection(filmSet); }),
      entry(tr('解散合集'), 'close', () => { closeTileMenu(true); dissolveCollection(filmSet); }),
    );
  } else {
    main.append(
      change,
      entry(tr('编辑资料'), 'edit', () => {
        closeTileMenu();
        openDetail(card._file, { trigger: card, edit: true });
      }),
    );
    if (!isSeries(card._file)) {
      const set = movieMembership.get(card._file.path);
      main.append(entry(tr(set ? '编辑合集' : '加入合集…'), 'collection', () => {
        closeTileMenu(true);
        editCollection(set, set ? null : card._file);
      }));
    }
    const { target } = detailDestination(card._file, groupFor(card._file));
    if (!target.path.startsWith('quark://')) main.append(entry(tr('在 Finder 中显示'), 'reveal', () => {
      closeTileMenu(true);
      send('reveal', { path: target.path });
    }));
  }

  let collapseTimer;
  function collapse() {
    clearTimeout(collapseTimer);
    choices.hidden = true;
    change.setAttribute('aria-expanded', 'false');
  }
  function expand(focus) {
    clearTimeout(collapseTimer);
    if (choices.hidden) {
      const group = filmSet ? filmSet.files : groupFor(card._file);
      const targets = filmSet ? movieCategoryOptions() : categories;
      choices.replaceChildren(...targets.map(c => {
        const current = group.every(f => f.category === c.id);
        const label = categoryName(c);
        const item = entry(label, 'check', () => {
          closeTileMenu(true);
          if (current) return;
          if (filmSet) assignCollection(filmSet, c.id);
          else send('item-category', { category: c.id, paths: group.map(f => f.path) });
        }, 'menuitemradio');
        item.title = label;
        item.setAttribute('aria-checked', String(current));
        return item;
      }));
      change.setAttribute('aria-expanded', 'true');
      choices.hidden = false;
      const rect = main.getBoundingClientRect();
      const right = innerWidth - rect.right, left = rect.left;
      choices.style.setProperty('--menu-space', Math.floor(Math.max(left, right) - 8) + 'px');
      const flip = right < choices.offsetWidth + 8 && left > right;
      placeTileMenu(choices, flip ? left - choices.offsetWidth : rect.right, rect.top);
      choices.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest' });
    }
    if (focus) (choices.querySelector('[aria-checked="true"]') || choices.firstElementChild)?.focus();
  }
  collapse();
  // Allow diagonal travel across a neighboring command into the submenu.
  choices.onpointerenter = () => clearTimeout(collapseTimer);
  for (const item of main.children) {
    item.onpointerenter = () => {
      clearTimeout(collapseTimer);
      item.focus({ preventScroll: true });
      if (item === change) expand(false);
      else if (!choices.hidden) collapseTimer = setTimeout(collapse, 180);
    };
  }
  layer.onclick = e => {
    if (e.target === layer) closeTileMenu(true);
  };
  layer.onkeydown = e => {
    const menu = e.target.closest('[role="menu"]');
    const rows = [...menu.children];
    const index = rows.indexOf(e.target);
    if (e.key === 'Escape' || e.key === 'ArrowLeft') {
      if (!choices.hidden) {
        collapse();
        change.focus();
      } else closeTileMenu(true);
    } else if (e.key === 'ArrowRight' && e.target === change) {
      expand(true);
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      if (menu === main) collapse();
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 :
        e.key === 'ArrowDown' ? index + 1 : index <= 0 ? rows.length - 1 : index - 1;
      rows[next % rows.length]?.focus();
    } else {
      if (e.key === 'Tab' || e.metaKey) closeTileMenu(true);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  activeTileMenu = { card, layer };
  document.body.append(layer);
  placeTileMenu(main, x, y);
  (keyboard ? main.firstElementChild : main).focus({ preventScroll: true });
}

function bindTileMenu() {
  const selector = '#iina-cinema .tile';
  document.addEventListener('contextmenu', e => {
    let target = e.target;
    if (activeTileMenu?.layer.contains(target)) {
      e.preventDefault();
      if (target !== activeTileMenu.layer) return;
      closeTileMenu();
      target = document.elementFromPoint(e.clientX, e.clientY);
    }
    const card = target?.closest(selector);
    if (!card) return;
    e.preventDefault();
    openTileMenu(card, e.clientX, e.clientY, false);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
    const card = e.target.closest(selector);
    if (!card) return;
    e.preventDefault();
    const rect = card.getBoundingClientRect();
    openTileMenu(card, rect.left + 12, rect.top + 12, true);
  });
  document.addEventListener('scroll', e => {
    if (activeTileMenu && !activeTileMenu.layer.contains(e.target)) closeTileMenu();
  }, true);
  window.addEventListener('blur', () => closeTileMenu());
  window.addEventListener('resize', () => closeTileMenu());
}
