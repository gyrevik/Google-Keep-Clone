import { SITE, call } from './core.js';

const [who, label, status] = ['who', 'label', 'status'].map(id => document.getElementById(id));

async function showWho() {
  try {
    const { email } = await call('me');
    who.textContent = `Signed in as ${email}. Click the toolbar button on any page to save it.`;
  } catch (e) {
    if (e.status !== 401) { who.textContent = e.message; return; }
    const a = document.createElement('a');
    Object.assign(a, { href: `${SITE}/api/login`, target: '_blank', textContent: 'Sign in to Focus Notes' });
    who.replaceChildren(a, ' to start saving pages.');
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) showWho(); }); // back from signing in
showWho();

label.value = (await chrome.storage.local.get('label')).label ?? 'Links';
document.querySelector('form').addEventListener('submit', async e => {
  e.preventDefault();
  await chrome.storage.local.set({ label: label.value.trim() });
  status.textContent = 'Saved.';
});
document.querySelector('button').disabled = false;
