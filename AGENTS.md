# Learning

A private app for what one person learns: notes from books, podcasts, articles, videos and AI chats, and their own thoughts. It's built on the shared app kit (`@app-builder/core`, pinned in vendor/) and is used mostly inside Ri, often on a phone. README.md says what it does and how to run, back up and move it.

## What must stay true

- **Writing is instant.** Note is on every screen and opens ready to type. Nothing asks what kind of thing it is, for a title, or for a page number. A page number only ever comes from a photo.
- **Two kinds of words, never mixed.** `theirs` is the source's own words, `mine` is the person's. Never guess which from style. A source of kind `chat` is an AI's words and is drawn in a gray box, since it isn't a source to quote. Literata and the yellow highlight mean the source's words and nothing else.
- **Nothing they wrote is lost.** Everything written and not yet in the notes lives in `Drafts` (`src/drafts.ts`), never in a form's own state, and is saved to the `drafts` table as they type. A failed save keeps the words, says so, and is tried again. Words that would be thrown away are asked about first. The full page keeps unsaved lines and sends them again.
- **No dead ends.** Don't add a tab, button or empty screen for something that doesn't work yet.
- Copy is plain and short, with no dashes or semicolons. No sparkle or wand icons.

## Where things are

- `app.config.ts`: name, id and port. The id names the data folder, so it never changes.
- `src/app.ts`: every action, the card, the records assistants can mention, and migrations. `src/store.ts` is the queries behind them. `src/schema.ts` is the tables, and `src/kind-names.ts` the kinds (apart, so the browser never loads Drizzle).
- `src/lookup.ts`: finding a book, show, article or video from a title or link. Only public addresses are fetched.
- `src/page-photo.ts`: reading the marked words in a photo, with the person's own model in Ri (`ri__read_image`).
- `src/drafts.ts`: every note being written or changed, until it's saved. A form reads one by its ID and changes it there, so the Note button and the Timeline's box show the same words. `src/page-doc.ts`: the full page while it's written on, saving what changed. `src/desk.tsx`: what outlives any one screen (the drafts, the open page, photos being read).
- `src/room.ts`: how much one note can hold, and where a longer one is split.
- `src/note-form.tsx`, `src/reading.tsx`, `src/mark-photo.tsx`, `src/source-picker.tsx`: writing. `src/timeline.tsx`, `src/library.tsx`, `src/source-page.tsx`, `src/search.tsx`: reading back. `src/cards.tsx`: the card `show_notes` draws in a chat.
- `src/root.tsx` and `src/routes.ts` are the app at its own address. `src/main.tsx` is the same screens inside an assistant.

## Tables

`sources` is a book, episode, article, video, chat or anything else. `notes` is one thing learned, with its source or none. `sittings` is one stretch on the full page, which the timeline shows as one entry, and a batch copied in. `page_photos` is a photo and what was read from it, and can arrive before or after its note. `drafts` is a note started and not saved, or a change not finished: the screens' own, never shown to an assistant, and included in an export.

## Inside an assistant

- The screens run in a sandbox with no network. Everything goes through actions, so a cover comes through `read_covers` and a photo is sent in pieces. Fonts and styles are built in.
- One call from the screens may be at most 64 KB, so one note holds `NOTE_ROOM` bytes. Longer writing becomes several notes. `PageDoc` splits a long save, and `read_covers` answers a few at a time.
- Actions with `audience: [...both]` are for assistants and the screens. The others are `visibility: ["app"]`: the screens' own, kept from the model. Deleting is one of those.
- `--app-inset-bottom` is what the phone's keyboard or home bar covers. Anything at the bottom of a screen keeps clear of it.
- Talk shows only where the host can listen (`client.can.dictate`). Photo needs a host that can take one (`client.can.addPhotos`), and inside a host it waits for `dictate` too: a Ri from before both arrived says it can take a photo and then can't read it (`takesPhotos` in `src/parts.tsx`).

## Changing it

- `pnpm typecheck`, `pnpm test` and `pnpm build`. Tests make their own data folder. `pnpm preview` runs it on an invented library. Use a temporary APP_DATA_DIR for anything else you run by hand, and never the real one.
- Append a migration to change a table. Never edit one that has shipped. Build writes migrations/.
- Tests, docs and commits use made-up notes and books. The person's own notes, covers and photos never go in this repository.
- To change the app they use: commit, then `pnpm exec app-builder change`, which checks the commit in a copy and switches only when everything passes. Never run this folder against their data. See .agents/skills/build-personal-app/SKILL.md.
