import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { useAppClient } from "@app-builder/core/react";
import { count } from "./dates";
import { useDesk } from "./desk";
import { CameraIcon, DownIcon, KeyboardIcon, PenIcon, QuoteIcon } from "./icons";
import { usePhotoPicker } from "./mark-photo";
import { isQuote, type Block, type Field, type PageDoc } from "./page-doc";
import { Cover, Editable, PhotoWords, Talk, Trouble, Words, caretIn, joined, placeCaret, stay, takesPhotos, textOf } from "./parts";
import { SourcePicker } from "./source-picker";

/** Over everything while they read: the page they're writing on, then what they wrote once it's done. */
export function Reading() {
  const { page, pageShown, finished } = useDesk();
  if (!pageShown) return null;
  if (finished) return <Finished />;
  return page ? <Page key={page.id} doc={page} /> : null;
}

const About = ({ doc }: { doc: PageDoc }) => <>{doc.source ? <Cover source={doc.source} size="chip" /> : <PenIcon size={18} />}<b>{doc.source?.title ?? "My thoughts"}</b></>;

function Page({ doc }: { doc: PageDoc }) {
  const client = useAppClient(), { putAway, finishPage, addPhoto, photos, listening } = useDesk();
  useSyncExternalStore(doc.subscribe, doc.snapshot, doc.snapshot);
  const words = useRef(new Map<string, HTMLElement>()), scroll = useRef<HTMLDivElement>(null);
  const at = useRef<{ id: string; field: Field } | null>(null);
  /** The same, for what the buttons say about it. */
  const [on, setOn] = useState<string | null>(null);
  /** What was just pasted as several notes, until they type or go somewhere else. */
  const pasted = useRef<{ first: string; before: string; lines: string[]; after: string; rest: string[] } | null>(null);
  /** The note they've typed in since they opened the page or last talked. */
  const typed = useRef<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const seen = useCallback((element: HTMLElement) => {
    // Clear of the toolbar and the keyboard, with a little room to see what comes next.
    const area = scroll.current!, box = area.getBoundingClientRect(), line = element.getBoundingClientRect();
    if (line.bottom > box.bottom - 24) area.scrollTop += line.bottom - box.bottom + 48;
    else if (line.top < box.top + 8) area.scrollTop -= box.top - line.top + 24;
  }, []);
  const go = useCallback((id: string, field: Field, letter: number | "end") => {
    const element = words.current.get(id + field);
    if (!element) return;
    placeCaret(element, letter); seen(element);
  }, [seen]);
  /** Change which notes there are, then carry on typing in one of them, all within the key press so the keyboard stays up. */
  const then = useCallback((change: () => { id: string; field: Field; letter: number | "end" } | void) => {
    let to: { id: string; field: Field; letter: number | "end" } | void;
    flushSync(() => { to = change(); });
    if (to!) go(to!.id, to!.field, to!.letter);
  }, [go]);

  const next = useCallback((id: string, field: Field) => {
    const index = doc.at(id), block = doc.blocks[index], element = words.current.get(id + field);
    if (!block || !element) return;
    const text = textOf(element);
    if (field === "theirs") { then(() => { const after = doc.blocks[index + 1]; const made = after && !isQuote(after) && !after.mine ? after : doc.insert(index + 1); return { id: made.id, field: "mine", letter: 0 }; }); return; }
    const letter = caretIn(element) ?? text.length, before = text.slice(0, letter).trimEnd(), after = text.slice(letter).trimStart();
    // One empty line is enough to write on.
    if (!before && !after) return;
    then(() => {
      if (!before) { doc.insert(index); return { id, field: "mine", letter: 0 }; }
      if (after) doc.put(id, { mine: before });
      return { id: doc.insert(index + 1, { mine: after }).id, field: "mine", letter: 0 };
    });
  }, [doc, then]);
  /** Backspace at the very start: an empty note goes, and one with words joins the one above. */
  const back = useCallback((id: string, field: Field) => {
    const index = doc.at(id), block = doc.blocks[index], element = words.current.get(id + field), above = doc.blocks[index - 1];
    if (!block || !element || caretIn(element) !== 0) return false;
    const text = textOf(element);
    if (!text) {
      if (field === "mine" && isQuote(block)) { go(id, "theirs", "end"); return true; }
      if (doc.blocks.length === 1 && !block.photoId) return false;
      then(() => { doc.remove(id); const near = above ?? doc.blocks[0]; return { id: near.id, field: above && isQuote(near) && !near.mine ? "theirs" : "mine", letter: "end" }; });
      return true;
    }
    if (field === "mine" && above && !isQuote(above) && !isQuote(block)) {
      const letter = above.mine.trimEnd().length;
      then(() => { doc.put(above.id, { mine: joined(above.mine, text) }); doc.remove(id); return { id: above.id, field: "mine", letter: letter ? letter + 1 : 0 }; });
      return true;
    }
    return false;
  }, [doc, then, go]);
  const paste = useCallback((id: string, field: Field, event: React.ClipboardEvent) => {
    const lines = event.clipboardData.getData("text/plain").split(/\r?\n+/).map((line) => line.trim()).filter(Boolean);
    const element = words.current.get(id + field);
    if (field !== "mine" || lines.length < 2 || !element) return;
    // Several lines are several notes. "Their words" makes them one passage.
    event.preventDefault();
    getSelection()?.deleteFromDocument();
    const text = textOf(element), letter = caretIn(element) ?? text.length, before = text.slice(0, letter), after = text.slice(letter);
    then(() => {
      const index = doc.at(id);
      doc.put(id, { mine: before.trim() ? joined(before, lines[0]) : lines[0] });
      const rest = lines.slice(1).map((line, offset) => doc.insert(index + 1 + offset, { mine: offset === lines.length - 2 && after.trim() ? joined(line, after) : line }).id);
      pasted.current = { first: id, before, lines, after, rest };
      return { id: rest[rest.length - 1], field: "mine", letter: "end" };
    });
  }, [doc, then]);

  // React's own beforeinput isn't the browser's, and only the browser's sees Return on every phone keyboard.
  useEffect(() => {
    const area = scroll.current;
    if (!area) return;
    let shift = false;
    const where = (event: Event) => { const element = (event.target as HTMLElement).closest<HTMLElement>("[data-block]"); return element ? { id: element.dataset.block!, field: element.dataset.field as Field } : null; };
    const key = (event: KeyboardEvent) => {
      shift = event.shiftKey;
      const on = where(event);
      if (!on || event.isComposing) return;
      if (event.key === "Backspace" && !event.metaKey && back(on.id, on.field)) event.preventDefault();
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        const element = words.current.get(on.id + on.field)!, selection = getSelection();
        if (event.shiftKey || event.metaKey || event.altKey || !selection?.isCollapsed) return;
        const all = [...area.querySelectorAll<HTMLElement>("[data-block]")], to = all[all.indexOf(element) + (event.key === "ArrowUp" ? -1 : 1)];
        const caret = selection.rangeCount ? selection.getRangeAt(0).getClientRects()[0] : undefined, box = element.getBoundingClientRect();
        // From the first or last line, on to the next note. In an empty one there's nowhere else to go.
        const edge = !caret || (event.key === "ArrowUp" ? caret.top - box.top < caret.height * 0.8 : box.bottom - caret.bottom < caret.height * 0.8);
        if (to && edge) { event.preventDefault(); placeCaret(to, event.key === "ArrowUp" ? "end" : 0); seen(to); }
      }
    };
    const input = (event: InputEvent) => {
      const on = where(event);
      if (!on) return;
      if (event.inputType === "insertParagraph" || (event.inputType === "insertLineBreak" && !shift)) { event.preventDefault(); next(on.id, on.field); }
      else if (event.inputType === "deleteContentBackward" && back(on.id, on.field)) event.preventDefault();
    };
    area.addEventListener("keydown", key); area.addEventListener("beforeinput", input);
    return () => { area.removeEventListener("keydown", key); area.removeEventListener("beforeinput", input); };
    // Choosing what it's about takes the page's place, and coming back is a new one to listen to.
  }, [next, back, seen, picking]);
  // Opening it is meant for writing, so the cursor goes to the end.
  const end = useCallback(() => then(() => {
    const last = doc.blocks[doc.blocks.length - 1];
    if (!isQuote(last) && !last.mine.trim()) return { id: last.id, field: "mine", letter: 0 };
    return { id: doc.insert(doc.blocks.length).id, field: "mine", letter: 0 };
  }), [doc, then]);
  const opened = useRef(false);
  useLayoutEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const last = doc.blocks[doc.blocks.length - 1];
    // A line to write on, ready before the first paint. React is already drawing here, so no flushSync.
    if (isQuote(last)) { const made = doc.insert(doc.blocks.length); requestAnimationFrame(() => go(made.id, "mine", 0)); }
    else go(last.id, "mine", "end");
  }, [doc, go]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key !== "Escape") return; if (picking) setPicking(false); else putAway(); };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [putAway, picking]);
  // A note that grew too long carries on in the next, and so do they.
  useEffect(() => {
    const { split } = doc;
    if (!split) return;
    doc.split = null;
    if (at.current?.id === split.id) go(split.into, isQuote(doc.blocks[doc.at(split.into)]) ? "theirs" : "mine", "end");
  }, [doc, doc.version, go]);
  // The words in a photo came.
  useEffect(() => {
    for (const block of doc.blocks) {
      const photo = block.photoId && !block.theirs ? photos[block.photoId] : undefined;
      if (photo?.state === "done") doc.put(block.id, { theirs: photo.words, page: photo.page, quoting: true });
    }
  }, [doc, doc.version, photos]);
  useEffect(() => client.setSection({ title: doc.source ? `Reading ${doc.source.title}` : "A page of thoughts", path: doc.source ? `/sources/${doc.source.id}` : "/" }), [client.setSection, doc.source]); // eslint-disable-line react-hooks/exhaustive-deps

  const camera = usePhotoPicker((file) => {
    const now = at.current ? doc.at(at.current.id) : -1, index = now < 0 ? doc.blocks.length - 1 : now, on = doc.blocks[index];
    const blank = on && !isQuote(on) && !on.mine.trim();
    const photo = doc.insert(blank ? index : index + 1, { photoId: addPhoto(file) });
    const under = doc.at(photo.id) + 1, after = doc.blocks[under];
    const line = after && !isQuote(after) && !after.mine.trim() ? after : doc.insert(under);
    requestAnimationFrame(() => go(line.id, "mine", 0));
  });
  /** Each time they talk is a new note, unless they're partway through typing a sentence, or on an empty line. */
  const heard = (text: string) => {
    const index = at.current ? doc.at(at.current.id) : -1, on = doc.blocks[index < 0 ? doc.blocks.length - 1 : index];
    pasted.current = null;
    // They're reading a passage out loud.
    if (on.quoting && !on.theirs.trim() && !on.photoId) { doc.put(on.id, { theirs: joined(on.theirs, text) }); requestAnimationFrame(() => go(on.id, "theirs", "end")); return; }
    const partway = typed.current === on.id && !/[.!?…]["”’)\]]*\s*$/.test(on.mine);
    typed.current = null;
    if (isQuote(on) || (on.mine.trim() && !partway)) { const made = doc.insert(doc.at(on.id) + 1, { mine: text }); requestAnimationFrame(() => go(made.id, "mine", "end")); return; }
    doc.put(on.id, { mine: joined(on.mine, text) });
    requestAnimationFrame(() => go(on.id, "mine", "end"));
  };
  /** What they've written, talked or pasted turns out to be the source's words, or the other way around. */
  const quote = () => {
    const run = pasted.current; pasted.current = null;
    const id = run ? run.first : at.current?.id ?? doc.blocks[doc.blocks.length - 1].id, index = doc.at(id), block = doc.blocks[index];
    if (!block) return;
    then(() => {
      if (run && run.rest.every((id) => doc.at(id) >= 0)) {
        // One passage, and what they'd written around it stays theirs.
        for (const id of run.rest) doc.remove(id);
        const theirs = run.lines.join("\n");
        const last = run.before.trim() ? (doc.put(id, { mine: run.before }), doc.add(index + 1, { theirs })) : (doc.remove(id), doc.add(index, { theirs }));
        if (run.after.trim()) doc.insert(doc.at(last.id) + 1, { mine: run.after });
        return { id: last.id, field: "theirs", letter: "end" };
      }
      if (!isQuote(block)) { doc.put(id, { quoting: true, theirs: block.mine, mine: "" }); return { id, field: "theirs", letter: "end" }; }
      if (!block.photoId && !block.mine.trim()) { doc.put(id, { quoting: false, mine: block.theirs, theirs: "" }); return { id, field: "mine", letter: "end" }; }
    });
  };
  const field = (block: Block, name: Field) => ({
    ref: (element: HTMLElement | null) => { if (element) words.current.set(block.id + name, element); else words.current.delete(block.id + name); },
    value: block[name], rev: block.rev, "data-block": block.id, "data-field": name,
    onText: (text: string) => { typed.current = block.id; pasted.current = null; doc.write(block.id, name, text); const element = words.current.get(block.id + name); if (element) seen(element); },
    onFocus: () => { const was = pasted.current; if (was && block.id !== was.first && !was.rest.includes(block.id)) pasted.current = null; at.current = { id: block.id, field: name }; setOn(block.id); setTyping(true); }, onBlur: () => setTyping(false),
    onPaste: (event: React.ClipboardEvent) => paste(block.id, name, event),
  });
  const current = doc.blocks[doc.at(on ?? "")] ?? doc.blocks[doc.blocks.length - 1];
  if (picking) return <div className="reading"><SourcePicker title="What are you reading?" onBack={() => setPicking(false)} onPick={(source) => { doc.changeSource(source); setPicking(false); }} /></div>;
  return <div className="reading" role="dialog" aria-modal="true" aria-label={doc.source ? `Notes on ${doc.source.title}` : "A page of thoughts"}>
    <header className="reading-head"><button type="button" className="round" aria-label="Put the page away" onClick={putAway}><DownIcon size={24} /></button>
      <button type="button" className="reading-about" aria-label={`About ${doc.source?.title ?? "my thoughts"}. Change it`} onClick={() => setPicking(true)}><About doc={doc} /></button>
      <button type="button" className="pill save" disabled={!doc.filled || busy || listening} onClick={async () => { setBusy(true); setProblem(""); try { await finishPage(); } catch (error) { setProblem((error as Error).message || "Please try again."); setBusy(false); } }}>{busy ? "Saving…" : "Done"}</button></header>
    {(problem || doc.trouble) && <Trouble>{problem || `Your last words aren’t saved yet. ${doc.trouble} Trying again…`}</Trouble>}
    <div className="reading-page" ref={scroll} onClick={(event) => { if (event.target === event.currentTarget || event.target === event.currentTarget.firstElementChild) end(); }}><div>
      {doc.blocks.map((block) => <div className="block" key={block.id}><div>
        {isQuote(block) && (block.theirs || !block.photoId ? <blockquote className="theirs"><p><Editable as="mark" label="The source’s words" placeholder={doc.source ? `From ${doc.source.title}` : "Their words"} {...field(block, "theirs")} /></p></blockquote>
          : <PhotoWords id={block.photoId} onRemove={() => doc.remove(block.id)} />)}
        {(!isQuote(block) || block.mine) && <Editable className="mine flat" label="Your note" placeholder={doc.blocks.length === 1 ? "What are you thinking?" : undefined} {...field(block, "mine")} />}
      </div>{block.page && <em>p. {block.page}</em>}</div>)}
    </div></div>
    <div className="tools">
      {takesPhotos(client) && <button type="button" className="tool" onClick={camera.choose}><CameraIcon />Photo</button>}
      <Talk onText={heard} />
      <button type="button" className="tool" {...stay} aria-pressed={isQuote(current)} disabled={isQuote(current) && (!!current.photoId || !!current.mine.trim())} onClick={quote}><QuoteIcon />Their words</button>
      {typing && <button type="button" className="tool last hide-keys" {...stay} aria-label="Hide the keyboard" onClick={() => (document.activeElement as HTMLElement | null)?.blur()}><KeyboardIcon size={23} /></button>}
    </div>
    {camera.screen}
  </div>;
}

/** What they wrote, once they're done. Nothing here needs them. */
function Finished() {
  const { finished, keepWriting, closeFinished } = useDesk();
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const { notes, sitting, source } = finished!;
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") closeFinished(); };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [closeFinished]);
  return <div className="reading finished" role="dialog" aria-modal="true" aria-label="Your notes from today">
    <div className="reading-page"><div>
      <h1>{count(notes.length, "note")}{sitting.minutes ? ` in ${count(sitting.minutes, "minute")}` : ""}</h1>
      <p className="from">{source ? <Cover source={source} size="chip" /> : <PenIcon size={18} />}<b>{source?.title ?? "My thoughts"}</b></p>
      {notes.map((note) => <div className="block" key={note.id}><div><Words note={note} source={source} flat /></div>{note.page && <em>p. {note.page}</em>}</div>)}
    </div></div>
    {problem && <Trouble>{problem}</Trouble>}
    <div className="two"><button type="button" className="pill soft" disabled={busy} onClick={async () => { setBusy(true); try { await keepWriting(); } catch (error) { setProblem((error as Error).message); setBusy(false); } }}>Keep writing</button><button type="button" className="pill" autoFocus onClick={closeFinished}>Close</button></div>
  </div>;
}
