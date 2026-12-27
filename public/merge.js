// Pure sync rules. An entry describes one local record: { key, rev, v, sent, dirty, deleted }.
//   rev:  last server version seen (0 = none)     v:    id of the local version
//   sent: id of the version last pushed           dirty: has changes the server hasn't confirmed
// Keys are "n:<note id>", "l:<label id>" and "f:<folder id>".

const words = n => JSON.stringify([n.title, n.text, n.type, n.items]);

/**
 * What to do with an incoming server version:
 * 'remote' take it, 'clean' already the same, 'rebase' keep ours and push it again, 'copy' keep both.
 */
export function decide(entry, data, remote) {
  if (!entry && !data) return 'remote';
  if (entry && !entry.dirty) return 'remote';
  if (entry?.v === remote.v) return 'clean';
  if (entry?.sent === remote.v) return 'rebase'; // our own earlier push; we've edited since
  if (!data) return 'remote'; // deleted here, changed there: the edit wins
  if (remote.deleted) return 'rebase'; // changed here, deleted there: the edit wins
  if (remote.key.startsWith('n:') && words(data) !== words(remote.data)) return 'copy';
  // Same words, different label/color/flags: ours wins, unless this device never knew the server's version.
  return entry?.rev ? 'rebase' : 'remote';
}

export const conflictCopy = (note, id) => ({ ...note, id, title: `${note.title} (conflict copy)`.trim(), updated: Date.now() });

/** Two devices may each have created "work". Keeps the smallest id, so every device picks the same one. */
export function mergeDuplicateLabels(notes, labels) {
  const keep = new Map(), replace = new Map();
  for (const l of [...labels].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const name = l.name.trim().toLowerCase();
    if (keep.has(name)) replace.set(l.id, keep.get(name));
    else keep.set(name, l.id);
  }
  if (!replace.size) return null;
  return {
    delLabels: [...replace.keys()],
    notes: notes.filter(n => n.labels.some(id => replace.has(id)))
      .map(n => ({ ...n, labels: [...new Set(n.labels.map(id => replace.get(id) ?? id))] })),
  };
}
