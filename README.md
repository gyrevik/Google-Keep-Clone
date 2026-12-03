# Focus Notes

A local, Keep-style notes app that shows only the notes whose labels you select.

**Run:** double-click `start.cmd` (needs Node), or `npm start` and open http://localhost:4747. **Test:** `npm test`.

## The three switches
- **Focus mode**: on, no label selected means no notes. Off, all notes show, like Keep.
- **Sticky labels**: on, label clicks add up; choose All or Any matching. Off, one label at a time.
- **Conceal hidden notes**: on, notes marked Hide disappear. Off, they show dimmed. This is not security.

Trash always shows everything in it, and is never emptied automatically.

## Your data
Notes live in this browser, for the address `http://localhost:4747`. Another browser, or a changed port, starts empty.
Clearing that site's data deletes them, so use **Export backup** regularly. **Import** merges a backup back in.

## Importing from Google Keep
Export only Keep at https://takeout.google.com, unzip it, click **Import** and select all the `.json` files.
Text, checklists, labels, colors, pins, archive and trash come across; images and other attachments don't.
