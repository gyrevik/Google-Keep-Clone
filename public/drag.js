// Dragging with a mouse, or press and hold on a touch screen. Notes are rearranged among each other, or put in
// a folder; folders are put in other folders. Shift+arrow keys move a focused note.
// Other cards move around the dragged one, which stays in the page: removing it would end a touch.
const HOLD_MS = 350, SLOP = 7, EDGE = 60, LINGER_MS = 700;

/**
 * Notes are `.note[data-id]`, folders `[data-folder]`, and places to drop either `[data-drop]` ('' = no folder).
 * hooks: canDrag() says if this view can be rearranged; drop(ids, id) gets a group's new order and the note that
 * moved; canPut/put(kind, id, folder) are for folders, kind is 'note' or 'folder'; linger(folder) is called when
 * something is held over one; ended() runs after every drag, also a cancelled one.
 */
export function makeDraggable(main, side, { canDrag, drop, canPut, put, linger, ended }) {
  let d = null; // { kind, id, card, grid, type, x, y, dx, dy, ghost, over, target, timer, frame, before, wait }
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
    if (d.grid) d.before = ids(d.grid);
    d.ghost = d.card.cloneNode(true);
    for (const k of ['data-k', 'data-id', 'data-folder', 'data-drop']) d.ghost.removeAttribute(k);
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
  function aim(el) {
    if (el === d.target) return;
    d.target?.classList.remove('target');
    clearTimeout(d.wait);
    d.target = el;
    d.ghost.classList.toggle('small', !!el); // see what's under it
    if (!el) return;
    el.classList.add('target');
    const id = el.dataset.drop;
    // Redrawing the sidebar would end the touch of a folder dragged from there.
    if (id && (d.kind === 'note' || d.type === 'mouse')) d.wait = setTimeout(() => linger(id), LINGER_MS);
  }
  function follow() {
    d.ghost.style.transform = `translate(${d.x - d.dx}px, ${d.y - d.dy}px)`;
    const under = document.elementFromPoint(d.x, d.y);
    const place = under?.closest('[data-drop]');
    aim(place && canPut(d.kind, d.id, place.dataset.drop || null) ? place : null);
    if (!d.grid || d.target) return;
    const hit = under?.closest('.note');
    const target = hit && hit !== d.card && hit.parentElement === d.grid ? hit : null;
    // After a swap the same card may still be under the pointer; wait until it has left that card.
    if (target && target !== d.over) moveTo(d.card, target);
    d.over = target;
  }
  function tick() {
    if (!d?.ghost) return;
    const box = [side, main].find(el => { const r = el.getBoundingClientRect(); return r.width && d.x >= r.left && d.x < r.right; });
    const r = box?.getBoundingClientRect();
    const speed = !box || (d.target && box === main) ? 0 : d.y < r.top + EDGE ? d.y - r.top - EDGE : d.y > r.bottom - EDGE ? d.y - r.bottom + EDGE : 0;
    if (speed) {
      const was = box.scrollTop;
      box.scrollTop += Math.max(-18, Math.min(18, speed / 4));
      if (box.scrollTop !== was) follow();
    }
    d.frame = requestAnimationFrame(tick);
  }
  function finish(keep) {
    if (!d) return;
    const { kind, id, card, grid, ghost, target, timer, wait, frame, before } = d;
    clearTimeout(timer);
    clearTimeout(wait);
    cancelAnimationFrame(frame);
    d = null;
    if (!ghost) return;
    ghost.remove();
    target?.classList.remove('target');
    card.classList.remove('gap');
    document.body.classList.remove('dragging');
    // The click that follows letting go must not open anything.
    const stop = e => { e.stopPropagation(); e.preventDefault(); };
    addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', stop, { capture: true }), 50);
    if (keep && target) put(kind, id, target.dataset.drop || null);
    else if (keep && grid) {
      const after = ids(grid);
      if (after.join() !== before.join()) drop(after, id);
    }
    ended();
  }

  function down(e) {
    if (d || e.button || !e.isPrimary) return;
    const folder = e.target.closest('[data-folder]'), note = e.target.closest('.note');
    if (folder) d = { kind: 'folder', card: folder, id: folder.dataset.folder };
    else {
      if (!note || !canDrag()) return;
      // On a touch screen, holding a link keeps the browser's own menu.
      if (e.target.closest(e.pointerType === 'mouse' ? 'button, input' : 'button, input, a')) return;
      d = { kind: 'note', card: note, id: note.dataset.id, grid: note.parentElement };
    }
    Object.assign(d, { type: e.pointerType, pointer: e.pointerId, x: e.clientX, y: e.clientY });
    if (d.type !== 'mouse') d.timer = setTimeout(lift, HOLD_MS);
  }
  for (const el of [main, side]) {
    el.addEventListener('pointerdown', down);
    el.addEventListener('touchmove', e => { if (d?.ghost) e.preventDefault(); }, { passive: false }); // don't scroll
    el.addEventListener('contextmenu', e => { if (d && d.type !== 'mouse') e.preventDefault(); });
  }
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
