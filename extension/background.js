import { SITE, call, realTitle, saveLink } from './core.js';

async function badge(tabId, text, color, title) {
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color });
    await chrome.action.setBadgeText({ tabId, text });
    await chrome.action.setTitle({ tabId, title });
  } catch { /* the tab was closed */ }
}

/** The tab's page. If it is still opening, waits for its final address and title, up to 5 seconds. */
async function pageOf(tab) {
  const end = Date.now() + 5000;
  let page;
  try {
    for (;;) {
      if (tab.url && !tab.pendingUrl) {
        if (page && page.url !== tab.url) break; // moved on to another page
        page = { url: tab.url, title: tab.title };
        if (tab.status === 'complete' || realTitle(page)) break;
      }
      if (Date.now() > end) break;
      await new Promise(r => setTimeout(r, 100));
      tab = await chrome.tabs.get(tab.id);
    }
  } catch { /* the tab was closed */ }
  return page ?? { url: tab.pendingUrl };
}

async function save(tab, reading) {
  const { label = 'Links', state, user } = await chrome.storage.local.get(['label', 'state', 'user']);
  try {
    await badge(tab.id, '…', '#666', 'Saving…');
    const page = await reading;
    if (!page.url) throw new Error('This page has no address');
    await badge(tab.id, '…', '#666', 'Saving…'); // opening a page clears the badge
    const me = await call('me');
    // What we remember about labels belongs to one account.
    const next = await saveLink(body => call('sync', { ...body, user: me.id }), user === me.id ? state : undefined, page, label);
    await chrome.storage.local.set({ state: next, user: me.id });
    await badge(tab.id, '✓', '#2b8a3e', 'Saved to Focus Notes');
    setTimeout(() => badge(tab.id, '', '#2b8a3e', 'Save this page to Focus Notes'), 3000);
  } catch (e) {
    await badge(tab.id, '!', '#c92a2a', `Not saved: ${e.message}`);
    if (e.status === 401) chrome.tabs.create({ url: `${SITE}/api/login` });
  }
}

let queue = Promise.resolve(); // one at a time, so two quick clicks don't both create the label
chrome.action.onClicked.addListener(tab => {
  const reading = pageOf(tab);
  queue = queue.then(() => save(tab, reading)).catch(console.error);
});
chrome.runtime.onInstalled.addListener(({ reason }) => {
  chrome.storage.local.remove('key'); // from before accounts
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
