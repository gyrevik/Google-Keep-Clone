import { cleanKey, post, pull } from './core.js';

const [key, label, status] = ['key', 'label', 'status'].map(id => document.getElementById(id));
const saved = await chrome.storage.local.get(['key', 'label', 'state']);
key.value = saved.key ?? '';
label.value = saved.label ?? 'Links';

document.querySelector('form').addEventListener('submit', async e => {
  e.preventDefault();
  status.textContent = 'Checking…';
  try {
    const k = cleanKey(key.value);
    const state = await pull(body => post(k, body), saved.state);
    await chrome.storage.local.set({ key: k, label: label.value.trim(), state });
    status.textContent = 'Connected. Click the toolbar button on any page to save it.';
  } catch (err) {
    status.textContent = `${err.message}. Nothing was changed.`;
  }
});
document.querySelector('button').disabled = false;
