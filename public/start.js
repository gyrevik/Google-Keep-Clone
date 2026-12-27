// Runs before the page is drawn: people who already use the app never see the welcome page.
// app.js decides for good once it has looked at the notes on this device.
try {
  if (localStorage.getItem('notelamp-open') || localStorage.getItem('focus-notes-settings') || /[?&](share-|signin=ok)/.test(location.search)) {
    document.documentElement.classList.add('app');
    document.title = 'Notelamp';
  }
} catch { /* storage is blocked: show the welcome page */ }
