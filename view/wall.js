// Keep complete CSS grid rows on either side of the viewport. Reserve the
// full height even while WebKit detaches the previous rows at a scroll jump.
const wall = { cards: [], start: 0, end: 0, columns: 0, pitch: 0, top: 0 };
const wallThreshold = 48;

function wallRange(count, columns, pitch, offset, height) {
  const rows = Math.ceil(count / columns);
  const first = Math.max(0, Math.min(rows - 1, Math.floor(offset / pitch)) - 2);
  const last = Math.min(rows, Math.max(1, Math.ceil((offset + height) / pitch)) + 2);
  return {
    start: first * columns,
    end: Math.min(count, last * columns),
    before: first * pitch,
    extent: rows * pitch,
  };
}

function wallPosition() {
  const grid = $('grid');
  const focused = document.activeElement?.closest('#grid .tile');
  let card = focused || (detailTrigger?.parentNode === grid && detailTrigger);
  if (!card && window.scrollY && grid.getBoundingClientRect().top < 0)
    card = [...grid.children].find(item => item.getBoundingClientRect().bottom > 0);
  if (!card) return;
  const { top, bottom } = card.getBoundingClientRect();
  return {
    card, focused, top, index: wall.start + [...grid.children].indexOf(card),
    visible: window.scrollY > 0 && top < innerHeight && bottom > 0,
  };
}

function mountPosters(grid, start, end) {
  wallPosters.clear();
  syncTiles(grid, wall.cards.slice(start, end));
  wall.start = start;
  wall.end = end;
}

function renderWall(cards, anchor) {
  wall.cards = cards;
  const grid = $('grid');
  grid.classList.toggle('windowed', cards.length > wallThreshold);
  let index = -1;
  if (anchor) {
    index = cards.findIndex(f => uid(f) === anchor.card._id);
    if (index < 0) index = Math.min(anchor.index, cards.length - 1);
  }
  if (cards.length <= wallThreshold) {
    grid.style.height = '';
    grid.style.paddingTop = '';
    wall.pitch = 0;
    mountPosters(grid, 0, cards.length);
  } else {
    // Measure a real row. The container queries control both columns and type.
    if (!grid.firstElementChild) mountPosters(grid, 0, 1);
    layoutWall(true, anchor?.visible ? index : -1, anchor?.top);
  }
  if (!anchor) return;
  const next = grid.children[index - wall.start];
  if (detailTrigger === anchor.card) detailTrigger = next;
  if (!next) return;
  if (anchor.focused && !next.contains(document.activeElement)) next.focus({ preventScroll: true });
  if (anchor.visible) window.scrollBy(0, next.getBoundingClientRect().top - anchor.top);
}

function layoutWall(force = false, index = -1, top = 0) {
  const count = wall.cards.length;
  if (count <= wallThreshold) return;
  const grid = $('grid'), style = getComputedStyle(grid);
  const columns = style.gridTemplateColumns.split(' ').length;
  const gap = parseFloat(style.rowGap);
  const pitch = grid.firstElementChild.getBoundingClientRect().height + gap;
  if (!(pitch > 0)) return;
  const rect = grid.getBoundingClientRect();
  const resized = wall.pitch !== pitch || wall.columns !== columns;
  if (!force && resized && wall.pitch && window.scrollY > wall.top) {
    const offset = window.scrollY - wall.top;
    const row = Math.floor(offset / wall.pitch);
    index = Math.min(count - 1, row * wall.columns);
    top = row * wall.pitch - offset;
  }
  wall.top = rect.top + window.scrollY;
  wall.columns = columns;
  wall.pitch = pitch;
  const offset = index < 0 ? -rect.top : Math.floor(index / columns) * pitch - top;
  const { start, end, before, extent } = wallRange(count, columns, pitch, offset, innerHeight);
  if (!force && !resized && start === wall.start && end === wall.end) return;
  grid.style.height = extent - gap + 'px';
  grid.style.paddingTop = before + 'px';
  mountPosters(grid, start, end);
  if (!force && index >= 0) window.scrollTo(0, wall.top + offset);
}

function bindWall() {
  // WebKit can suspend animation frames while IINA's window is obscured.
  // Scroll events already arrive per frame and only row crossings change the DOM.
  const update = () => layoutWall();
  window.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', update);
  const observer = new ResizeObserver(update);
  for (const id of ['grid', 'feature', 'continue-section', 'status']) observer.observe($(id));
}
