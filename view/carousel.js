// Mac standalone window. The slot survives redraws, its controls do not.
function bindDesktopCarousel(slot) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const staging = el('div');
  staging.hidden = true;
  document.body.append(staging);
  let timer, pending, blurred = false, hovering = slot.matches(':hover');

  function allowed() {
    return !hovering && !blurred && !document.hidden && !motion.matches &&
      window.scrollY < slot.offsetHeight * .25 && $('overlay').hidden &&
      !slot.querySelector(':focus-visible') && !document.querySelector('dialog[open], .tile-menu-layer, .select-menu');
  }
  function stop() {
    clearTimeout(timer);
    if (!pending) return;
    waitingArt.get(pending._key)?.nodes.delete(pending);
    pending.remove();
    pending = null;
  }
  function schedule() {
    stop();
    const controls = slot.querySelector('.switches');
    if (controls && allowed()) timer = setTimeout(() => prepare(controls, 1), 6000);
  }

  // Keep the current cover up until its successor is decoded. A hover,
  // a new selection or a replacement list invalidates the pending handoff.
  function prepare(controls, step) {
    if (!controls.isConnected || !allowed()) return;
    const index = [...controls.children].findIndex(dot => dot.getAttribute('aria-pressed') === 'true');
    const target = (index + step) % focusList.length;
    const file = focusList[target];
    if (index < 0 || !file || step >= focusList.length) return;
    const preview = artwork(el('div'), file, 'wide');
    pending = preview;
    staging.append(preview);
    function finish() {
      if (pending !== preview) return;
      stop();
      if (!controls.isConnected || !allowed()) return;
      if (focusList[target] !== file) return schedule();
      if (!preview._img.naturalWidth && controls.closest('.hero').classList.contains('loaded')) {
        if (step + 1 < focusList.length) return prepare(controls, step + 1);
        return schedule();
      }
      controls.children[target].click();
    }
    preview._ready = preview._empty = finish;
    timer = setTimeout(finish, 4000);
  }

  // Arrows, dots and the timer all use the same existing navigation action.
  // Preserve the outgoing crop even when switching between stills and posters.
  slot.addEventListener('click', event => {
    const button = event.target.closest('.hero-arrow, .dot');
    if (!button) return;
    schedule();
    if (motion.matches) return;
    const previous = slot.firstElementChild;
    const old = previous._img;
    const style = getComputedStyle(old);
    const crop = {};
    for (const name of ['width','left','right','objectFit','objectPosition','filter']) crop[name] = style[name];
    // Run just after this button's onclick, before another click can replace the hero.
    button.addEventListener('click', () => {
      const hero = slot.firstElementChild;
      if (!hero || hero === previous) return;
      if (old.naturalWidth) {
        Object.assign(old.style, crop, {opacity:'1', pointerEvents:'none'});
        hero.append(old);
        old.animate([{opacity:1},{opacity:0}], {duration:460, easing:'ease-in-out', fill:'forwards'});
        setTimeout(() => old.remove(), 500);
      }
      hero.querySelector('.story').animate([{opacity:.15},{opacity:1}], {duration:360, easing:'ease-out'});
    }, {once:true});
  }, true);

  const changes = new MutationObserver(records => {
    // The fade's cleanup and routine watch-progress updates must not
    // postpone the next slide or restart an in-flight artwork request.
    if (records.some(r => r.type === 'attributes' || r.target === slot ||
        [...r.addedNodes, ...r.removedNodes].some(n => n.matches?.('.switches,.tile-menu-layer,.select-menu'))))
      schedule();
  });
  changes.observe(slot, {childList:true, subtree:true});
  changes.observe(document.body, {childList:true});
  changes.observe($('overlay'), {attributeFilter:['hidden']});
  for (const dialog of document.querySelectorAll('dialog')) changes.observe(dialog, {attributeFilter:['open']});
  slot.addEventListener('mouseenter', () => { hovering = true; stop(); });
  slot.addEventListener('mouseleave', () => { hovering = false; schedule(); });
  slot.addEventListener('focusin', schedule);
  slot.addEventListener('focusout', () => queueMicrotask(schedule));
  window.addEventListener('blur', () => { blurred = true; stop(); });
  window.addEventListener('focus', () => { blurred = false; hovering = slot.matches(':hover'); schedule(); });
  window.addEventListener('scroll', schedule, {passive:true});
  window.addEventListener('resize', schedule);
  document.addEventListener('visibilitychange', schedule);
  motion.addEventListener('change', schedule);
  schedule();
}
bindDesktopCarousel($('feature'));
