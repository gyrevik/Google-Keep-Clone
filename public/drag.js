// Rearranging notes: drag with a mouse, press and hold on a touch screen, or Shift+arrow keys on a focused note.
// Other cards move around the dragged one, which stays in the page: removing it would end a touch.
const HOLD_MS = 350, SLOP = 7, EDGE = 60;

/**
 * hooks: canDrag() says if this view can be rearranged; drop(ids, id) gets the group's new order and the
 * note that moved; ended() runs after every drag, also a cancelled one.
 */
export function makeDraggable(main, { canDrag, drop, ended }) {
  let d = null; // { card, grid, id, type, x, y, dx, dy, ghost, over, timer, frame, before }
  const cards = grid => [...grid.querySelectorAll(':scope > .note')];
  const ids = grid => cards(grid).map(c => c.dataset.id);

  function moveTo(card, target) {
    const all = cards(card.parentElement), from = all.indexOf(card), to = all.indexOf(target);
    if (to > from) card.before(...all.slice(from + 1, to + 1));
    else card.after(...all.slice(to, from));
  }
  function lift() {
    const r = d.card.getBoundingClientRect();
    d.dx = d.x - r.left;
    d.dy = d.y - r.top;
    d.before = ids(d.grid);
    d.ghost = d.card.cloneNode(true);
    d.ghost.removeAttribute('data-k');
    d.ghost.setAttribute('aria-hidden', 'true');
    d.ghost.classList.add('lifted');
    d.ghost.style.width = `${r.width}px`;
    d.ghost.style.height = `${r.height}px`;
    document.body.append(d.ghost);
    d.card.classList.add('gap');
    document.body.classList.add('dragging');
    if (d.type !== 'mouse') navigator.vibrate?.(12);
    follow();
    d.frame = requestAnimationFrame(tick);
  }
  function follow() {
    d.ghost.style.transform = `translate(${d.x - d.dx}px, ${d.y - d.dy}px)`;
    const hit = document.elementFromPoint(d.x, d.y)?.closest('.note');
    const target = hit && hit !== d.card && hit.parentElement === d.grid ? hit : null;
    // After a swap the same card may still be under the pointer; wait until it has left that card.
    if (target && target !== d.over) moveTo(d.card, target);
    d.over = target;
  }
  function tick() {
    if (!d?.ghost) return;
    const r = main.getBoundingClientRect();
    const speed = d.y < r.top + EDGE ? d.y - r.top - EDGE : d.y > r.bottom - EDGE ? d.y - r.bottom + EDGE : 0;
    if (speed) {
      const was = main.scrollTop;
      main.scrollTop += Math.max(-18, Math.min(18, speed / 4));
      if (main.scrollTop !== was) follow();
    }
    d.frame = requestAnimationFrame(tick);
  }
  function finish(keep) {
    if (!d) return;
    const { card, grid, id, ghost, timer, frame, before } = d;
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    d = null;
    if (!ghost) return;
    ghost.remove();
    card.classList.remove('gap');
    document.body.classList.remove('dragging');
    // The click that follows letting go must not open the note.
    const stop = e => { e.stopPropagation(); e.preventDefault(); };
    addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', stop, { capture: true }), 50);
    const after = ids(grid);
    if (keep && after.join() !== before.join()) drop(after, id);
    ended();
  }

  main.addEventListener('pointerdown', e => {
    const card = e.target.closest('.note');
    if (d || !card || e.button || !e.isPrimary || !canDrag()) return;
    // On a touch screen, holding a link keeps the browser's own menu.
    if (e.target.closest(e.pointerType === 'mouse' ? 'button, input' : 'button, input, a')) return;
    d = { card, grid: card.parentElement, id: card.dataset.id, type: e.pointerType, pointer: e.pointerId, x: e.clientX, y: e.clientY };
    if (d.type !== 'mouse') d.timer = setTimeout(lift, HOLD_MS);
  });
  addEventListener('pointermove', e => {
    if (e.pointerId !== d?.pointer) return;
    const far = Math.hypot(e.clientX - d.x, e.clientY - d.y) > SLOP;
    if (!d.ghost && !far) return;
    if (!d.ghost && d.type !== 'mouse') return finish(false); // scrolling, not holding
    if (!d.ghost) lift();
    d.x = e.clientX;
    d.y = e.clientY;
    follow();
  });
  addEventListener('pointerup', e => { if (e.pointerId === d?.pointer) finish(true); });
  addEventListener('pointercancel', e => { if (e.pointerId === d?.pointer) finish(false); });
  addEventListener('blur', () => finish(false));
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && d?.ghost) { e.preventDefault(); finish(false); }
  }, true);
  main.addEventListener('touchmove', e => { if (d?.ghost) e.preventDefault(); }, { passive: false }); // don't scroll
  main.addEventListener('contextmenu', e => { if (d && d.type !== 'mouse') e.preventDefault(); });
  main.addEventListener('dragstart', e => { if (e.target.closest?.('.note')) e.preventDefault(); }); // links

  main.addEventListener('keydown', e => {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    const card = e.target;
    if (!step || !e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || !card.matches('.note') || !canDrag()) return;
    e.preventDefault();
    const all = cards(card.parentElement), target = all[all.indexOf(card) + step];
    if (!target) return;
    moveTo(card, target);
    drop(ids(card.parentElement), card.dataset.id);
  });

  return { active: () => !!d?.ghost };
}
