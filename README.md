# Focus Notes

A Keep-style notes app that shows only the notes whose labels you select.

**Run:** double-click `start.cmd` (needs Node), or `npm start` and open http://localhost:4747. **Test:** `npm test`.

## The three switches
- **Focus mode**: on, no label selected means no notes. Off, all notes show, like Keep.
- **Sticky labels**: on, label clicks add up; choose All or Any matching. Off, one label at a time.
- **Conceal hidden notes**: on, notes marked Hide disappear. Off, they show dimmed. This is not security.

Trash always shows everything in it, and is never emptied automatically.

## Your data
Every device keeps a full copy of your notes in its browser, so the app works offline. Without sync, that copy is the only one:
clearing the site's data deletes it, so use **Export backup**. **Import** merges a backup back in.
Storage is per address: `http://localhost:4747` and the hosted site have separate notes. Move them with Export and Import.

## Sync
The hosted site has one endpoint, `api/sync.js` (logic in `lib/sync-core.js`), and a Postgres database.
Open **Sync** in the sidebar on each device and enter the same key. Anyone with the key can read and change all notes.
Notes are encrypted in transit and at rest by the host, but not end to end.

- Same note edited on two devices at once: both versions are kept, one titled "(conflict copy)".
- Edited on one device and deleted on another: the edit wins.
- The three switches and the selected labels are per device.

Hosting needs two environment variables: `DATABASE_URL` (Neon) and `SYNC_KEY` (make one with `npm run new-key`). Tables are created on first use.
To change the key, change `SYNC_KEY`, redeploy, then disconnect and reconnect each device.
To try sync locally with a throwaway database: run `npm install`, set `SYNC_KEY` and `PORT=4790`, then `node serve.mjs --sync`.

## Importing from Google Keep
Export only Keep at https://takeout.google.com, unzip it, click **Import** and select all the `.json` files.
Text, checklists, labels, colors, pins, archive and trash come across; images and other attachments don't.

## Chrome extension
`extension/` adds a toolbar button that saves the current page's title and address as a new note, labeled "Links" by default.
1. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `extension` folder.
2. Enter your sync key on the settings page that opens. Pin the button from Chrome's puzzle-piece menu.

The button shows a tick when the note is saved, or "!" if it wasn't (hover to see why). It saves to the hosted site, so it needs a connection.
For a site at another address, change it in `extension/core.js` and `extension/manifest.json`.

## License
[MIT](LICENSE): anyone may use, copy, change, sell or relicense this code, as long as they keep the copyright notice.
