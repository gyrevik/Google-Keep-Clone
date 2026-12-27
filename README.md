# Notelamp

A Keep-style notes app: select labels to see only their notes, and put notes away in folders.

**Run:** double-click `start.cmd` (needs Node), or `npm start` and open http://localhost:4747. **Test:** `npm test`.

New visitors see a welcome page (`#welcome` in `public/index.html`, styled by `welcome.css`). It gives way to the app after signing in, writing a note or choosing to try it. To see it again, use a private window.

The user guide is `public/help.html`. Update it when something it describes changes.

## The switches
- **Show notes in folders** (`focus` in the code, reversed): off, the Notes view shows all notes except those in folders. On, it shows them too, like Keep.
- **Select several labels** (`sticky` in the code): on, label clicks add up; choose All or Any matching. Off, one label at a time.
- **Show hidden notes** (`conceal` in the code, reversed): off, notes marked Hide disappear. On, they show dimmed. This is not security.
- **Same-size notes** (`even` in the code): on, all cards are equal, in three columns, or two on a phone. Off, each is as tall as its text.

Trash always shows everything in it, and is never emptied automatically.

## Folders
A note can have many labels but is in one folder, and folders can hold folders: click **+** next to a folder, or **New subfolder** inside it. Right-click a folder to rename, move or delete it. Drag notes and folders onto a folder in the sidebar, or onto its tile above the notes when the sidebar is closed. Drop them on **Notes** to take them out.
Without a mouse: **Move to folder** on a note, or **Move folder** in an open folder.
- Notes in folders leave the default view, which is for what isn't put away yet. Picking a label, searching or turning on **Show notes in folders** still finds them.
- Deleting a folder deletes its subfolders too and moves their notes to the trash. Archived notes stay archived.

## Arranging notes
Drag a note to move it. On a touch screen, press and hold it first. With the keyboard, focus a note and press Shift with an arrow key.
The order syncs. New notes go on top, and pinned notes keep their own group.

## Your data
Every device keeps a full copy of your notes in its browser, so the app works offline. Without sync, that copy is the only one:
clearing the site's data deletes it, so use **Export backup**. **Import** merges a backup back in.
Storage is per address: `http://localhost:4747` and the hosted site have separate notes. Move them with Export and Import.

## Accounts and sync
Notes work without an account, in one browser. Sign in with Google under **Account** and they sync between your devices. Each account has its own notes, up to 20 MB.
The server is `lib/server.js` (sign-in, sessions) and `lib/sync-core.js` (notes), run by `api/[route].js` with a Postgres database.
Notes are encrypted in transit and at rest by the host, but not end to end.

- Same note edited on two devices at once: both versions are kept, one titled "(conflict copy)".
- Edited on one device and deleted on another: the edit wins.
- The switches and the selected labels are per device.
- Signing out removes the notes from that browser. They stay in the account.
- One person's notes never go into another's account: the browser tracks whose notes it holds, and the server refuses a mismatch.

### Hosting
Environment variables: `DATABASE_URL` (Neon), `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Tables are created on first use.
Create the Google client at https://console.cloud.google.com/auth/clients as a **Web application** with the redirect address `https://<your site>/api/callback`.
New accounts are refused once the database passes 400 MB.

`SYNC_KEY` is only for sites that synced before accounts existed. The first person to sign in on a browser that has the key gets those notes. After that, remove it.

To try accounts locally with a throwaway database and a pretend Google: `npm install`, then `npm run dev`. Everything is forgotten when it stops.

## Importing from Google Keep
Export only Keep at https://takeout.google.com, unzip it, click **Import** and select all the `.json` files.
Text, checklists, labels, colors, pins, archive and trash come across; images and other attachments don't.

## Sharing from a phone
Shared links become new notes labeled "Links".
- **Android:** open the site in Chrome, choose **Install app**, then pick Notelamp in any app's share menu.
- **iPhone:** web apps can't join the share menu, but a Shortcut can. Make one that accepts URLs from the share sheet, runs **URL Encode** on the input, then **Open URLs** with `https://<your site>/?share-url=` followed by the encoded text. It saves in Safari, so sign in there.

## Android app
`android/` is a small app that shows the site full screen in the phone's browser and adds it to the share menu. Changes to the site need no new version of the app.
- **Build:** with Java 21 (`JAVA_HOME`) and the Android SDK (`ANDROID_HOME`), run `gradlew assembleRelease` in `android/`.
- **Signing:** the key and its password are read from `focus-notes-signing` in your home folder. Never commit them. Updates must be signed with the same key.
- **Link to the site:** `public/.well-known/assetlinks.json` lists the key's fingerprint. Without a match, Android shows an address bar. An app from Google Play has a second fingerprint, which must be added there.
- For another site, change `site` and `asset_statements` in `android/app/src/main/res/values/values.xml`.

## Chrome extension
`extension/` adds a toolbar button that saves the current page's title and address as a new note, labeled "Links" by default.
1. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `extension` folder.
2. Sign in to Notelamp in the same Chrome; the extension saves to whoever is signed in there. Pin the button from Chrome's puzzle-piece menu.

The button shows a tick when the note is saved, or "!" if it wasn't (hover to see why). It saves to the hosted site, so it needs a connection.
For a site at another address, change it in `extension/core.js` and `extension/manifest.json`.

## License
[MIT](LICENSE): anyone may use, copy, change, sell or relicense this code, as long as they keep the copyright notice.
