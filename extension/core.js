// Talks to the Focus Notes sync endpoint. No chrome.* calls here, so it can be tested in Node.
export const SITE = 'https://focus-notes-nu.vercel.app'; // also listed in manifest.json, host_permissions
export const NO_STATE = { epoch: null, cursor: 0, labels: {} };

/** Chrome adds the site's own sign-in cookie, so whoever is signed in there is signed in here. */
export async function call(name, body) {
  let r;
  try {
    r = await fetch(`${SITE}/api/${name}`, {
      credentials: 'include', signal: AbortSignal.timeout(20_000),
      ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error("Couldn't reach Focus Notes");
  }
  if (r.ok) return r.json();
  const { error } = await r.json().catch(() => ({}));
  throw Object.assign(new Error(error ?? `Focus Notes answered ${r.status}`), { status: r.status });
}

/** Reads what changed since last time and remembers only the label names. */
export async function pull(send, state = NO_STATE) {
  let page;
  do {
    page = await send({ since: state.cursor });
    if (page.epoch !== state.epoch && state.cursor) { // a database we haven't met: start over
      state = NO_STATE;
      page.more = true;
      continue;
    }
    const labels = { ...state.labels };
    for (const c of page.changes) {
      if (!c.key.startsWith('l:')) continue;
      if (c.deleted) delete labels[c.key.slice(2)];
      else labels[c.key.slice(2)] = c.data.name;
    }
    state = { epoch: page.epoch, cursor: page.cursor, labels };
  } while (page.more);
  return state;
}

/** Chrome uses the address as the title of a page that has none (yet). */
export function realTitle({ url, title = '' }) {
  const bare = x => x.replace(/^\w+:\/\//, '').replace(/\/$/, '');
  return bare(title) === bare(url) ? '' : title;
}

/** Same fields as makeNote() in public/logic.js. */
export function linkNote(page, labels) {
  const now = Date.now();
  return {
    id: crypto.randomUUID(), type: 'text', title: realTitle(page), text: page.url, items: [], labels,
    color: 'default', pinned: false, hidden: false, archived: false, trashed: null, created: now, updated: now,
  };
}

/** Saves the page as a new note, creating the label if needed. Returns the state for next time. */
export async function saveLink(send, state, page, labelName) {
  state = await pull(send, state);
  const record = (prefix, data) => ({ key: `${prefix}:${data.id}`, base: 0, v: crypto.randomUUID(), deleted: false, data });
  const push = [], labels = [], name = labelName.trim();
  if (name) {
    let id = Object.keys(state.labels).sort().find(x => state.labels[x].trim().toLowerCase() === name.toLowerCase());
    if (!id) {
      id = crypto.randomUUID();
      push.push(record('l', { id, name }));
    }
    labels.push(id);
  }
  push.push(record('n', linkNote(page, labels)));
  await send({ since: state.cursor, push });
  return state; // the next pull reads our own changes back
}
