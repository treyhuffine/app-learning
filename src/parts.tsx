import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useAppClient, useHubConnect } from "@app-builder/core/react";
import { useNavigate } from "react-router";
import { useDesk } from "./desk";
import { MicIcon, MoreIcon, PenIcon } from "./icons";
import { KIND } from "./kinds";
import type { Note, SourceBrief } from "./store";

// Covers

const covers = new Map<string, Promise<string>>();
let asked: { id: string; done(url: string): void; failed(error: unknown): void }[] = [];
/** One request for every cover a screen asks for at once. Inside an assistant each request is a round trip. */
function readCover(call: ReturnType<typeof useAppClient>["call"], id: string) {
  const known = covers.get(id);
  if (known) return known;
  const cover = new Promise<string>((done, failed) => {
    asked.push({ id, done, failed });
    if (asked.length > 1) return;
    setTimeout(() => {
      const all = asked; asked = [];
      for (let start = 0; start < all.length; start += 12) {
        const some = all.slice(start, start + 12);
        call<{ id: string; url: string }[]>("read_covers", { ids: some.map((item) => item.id) }).then((found) => {
          for (const item of some) { const url = found.find((cover) => cover.id === item.id)?.url; if (url) item.done(url); else item.failed(new Error("No cover.")); }
        }, (error) => { for (const item of some) item.failed(error); });
      }
    }, 20);
  });
  covers.set(id, cover);
  cover.catch(() => covers.delete(id));
  return cover;
}
/** A source's cover, or what kind of thing it is when it has none. Decoration: its name is always beside it. */
export function Cover({ source, size = "row" }: { source: SourceBrief | null; size?: "row" | "chip" | "shelf" | "page" }) {
  const client = useAppClient();
  const id = source?.coverId ?? null;
  const [url, setURL] = useState(() => id && !client.embedded ? "/api/files/" + encodeURIComponent(id) : "");
  useEffect(() => {
    if (!id) return;
    if (!client.embedded) { setURL("/api/files/" + encodeURIComponent(id)); return; }
    let active = true;
    void readCover(client.call, id).then((url) => { if (active) setURL(url); }, () => {});
    return () => { active = false; };
  }, [client.embedded, client.call, id]);
  const Icon = source ? KIND[source.kind].Icon : PenIcon;
  const square = source?.kind !== "book";
  if (id) return <span className={`cover ${size} ${square ? "square" : ""}`} aria-hidden="true">{url && <img src={url} alt="" loading="lazy" onError={() => setURL("")} />}</span>;
  if (source?.kind === "book" && size !== "row" && size !== "chip") return <span className={`cover ${size} plain`} aria-hidden="true"><b>{source.title}</b><i>{source.author}</i></span>;
  return <span className={`tile ${size}`} aria-hidden="true"><Icon size={size === "chip" ? 17 : size === "row" ? 22 : 32} /></span>;
}

// Words

/** A note as it reads: the source's words in print and highlighted, the person's in bold, and an AI's in gray. */
export function Words({ note, source, flat }: { note: Pick<Note, "mine" | "theirs" | "photoId" | "page">; source: Pick<SourceBrief, "kind"> | null; flat?: boolean }) {
  return <>
    {note.theirs ? source?.kind === "chat" ? <p className="ai-words">{note.theirs}</p> : <Quote text={note.theirs} /> : note.photoId ? <PhotoWords id={note.photoId} /> : null}
    {note.mine && <p className={flat ? "mine flat" : "mine"}>{note.mine}</p>}
  </>;
}
export const Quote = ({ text }: { text: string }) => <blockquote className="theirs">{text.split(/\n+/).map((line, index) => <p key={index}><mark>{line}</mark></p>)}</blockquote>;

/** A photo whose words aren't here yet: being read, or why it couldn't be. */
export function PhotoWords({ id, onRemove }: { id: string; onRemove?(): void }) {
  const { photos, readPhoto } = useDesk();
  const state = photos[id];
  useEffect(() => { if (!state) void readPhoto(id); }, [id, state, readPhoto]);
  if (state?.state === "done") return <Quote text={state.words} />;
  if (state?.state !== "failed") return <p className="reading-words" role="status"><span aria-hidden="true" />Reading the words…</p>;
  return <div className="photo-failed" role="alert"><p>{state.error}</p><div>
    {state.needsRi ? <LetRiRead onLetIn={() => void readPhoto(id, true)} /> : <button type="button" className="quiet" onClick={() => void readPhoto(id, true)}>Try again</button>}
    {onRemove && <button type="button" className="quiet" onClick={onRemove}>Remove the photo</button>}
  </div></div>;
}
function LetRiRead({ onLetIn }: { onLetIn(): void }) {
  const hub = useHubConnect(), navigate = useNavigate();
  const [said, setSaid] = useState("");
  const connected = hub.hub?.state === "connected" && !hub.approving;
  const asked = useRef(false);
  useEffect(() => { if (connected && asked.current) { asked.current = false; onLetIn(); } }, [connected, onLetIn]);
  return <><button type="button" className="quiet strong" onClick={async () => {
    asked.current = true;
    try { setSaid(await hub.connect()); } catch { navigate("/settings"); }
  }}>Let Ri read photos</button>{said && <span role="status">{said}</span>}</>;
}

/**
 * Words the person types, as plain text that can sit in a highlight. The browser owns what's in it
 * while they type: it's only set again when `rev` says the words changed some other way.
 */
export const Editable = React.forwardRef<HTMLElement, {
  value: string; rev?: number; label: string; placeholder?: string; as?: "p" | "mark" | "div"; className?: string; autoFocus?: boolean; onText(text: string): void;
} & Omit<React.HTMLAttributes<HTMLElement>, "onInput" | "children" | "rev">>(function Editable({ value, rev = 0, label, placeholder, as = "p", className = "", autoFocus, onText, ...rest }, given) {
  const own = useRef<HTMLElement>(null);
  const latest = useRef(value); latest.current = value;
  useLayoutEffect(() => { const element = own.current!; if (textOf(element) !== latest.current) element.textContent = latest.current; }, [rev]);
  useLayoutEffect(() => { if (autoFocus) placeCaret(own.current!, "end"); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const Tag = as as "p";
  return <Tag {...rest} ref={(element: HTMLElement | null) => { own.current = element; if (typeof given === "function") given(element); else if (given) given.current = element; }}
    className={`editable ${className}`} contentEditable="plaintext-only" suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={label} data-placeholder={placeholder} autoCapitalize="sentences" spellCheck
    onInput={(event) => {
      const element = event.currentTarget as HTMLElement, text = textOf(element);
      // An emptied one keeps a stray line break, which would hide its placeholder.
      if (!text && element.firstChild) element.textContent = "";
      onText(text);
    }} />;
});
export const textOf = (element: HTMLElement) => (element.innerText ?? element.textContent ?? "").replace(/\n$/, "").replace(/\u00a0/g, " ");
/** Put the cursor in an element, that many letters in. */
export function placeCaret(element: HTMLElement, at: number | "end") {
  element.focus({ preventScroll: true });
  const selection = getSelection(), range = document.createRange();
  if (!selection) return;
  if (at === "end") { range.selectNodeContents(element); range.collapse(false); }
  else {
    const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let left = at, node = walk.nextNode();
    while (node && left > (node.textContent?.length ?? 0)) { left -= node.textContent!.length; node = walk.nextNode(); }
    if (node) range.setStart(node, left); else range.selectNodeContents(element);
    range.collapse(true);
  }
  selection.removeAllRanges(); selection.addRange(range);
}
/** How many letters into an element the cursor is, or null when it isn't there or something is selected. */
export function caretIn(element: HTMLElement) {
  const selection = getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed || !element.contains(selection.anchorNode)) return null;
  const range = selection.getRangeAt(0).cloneRange();
  range.setStart(element, 0);
  return range.toString().length;
}
/** Two pieces of talking or typing, with one space between them. */
export const joined = (before: string, after: string) => before.trimEnd() ? before.trimEnd() + (/\n$/.test(before) ? "\n" : " ") + after.trim() : after.trim();

// Controls

/** Keeps the keyboard up: pressing it never takes the cursor out of the words. */
export const stay = { onPointerDown: (event: React.PointerEvent) => event.preventDefault(), onMouseDown: (event: React.MouseEvent) => event.preventDefault() };
/**
 * Whether a photo can be taken here. Reading one takes Ri, and a Ri from before it could read photos
 * for apps still says it passes photos on. Listening came in the same version, so that tells them apart.
 */
export const takesPhotos = (client: Pick<ReturnType<typeof useAppClient>, "can" | "embedded">) => client.can.addPhotos && (!client.embedded || client.can.dictate);
/** Talk instead of typing. The host listens, so it's only where one can. */
export function Talk({ onText, className = "tool" }: { onText(text: string): void; className?: string }) {
  const client = useAppClient(), { say, listening, setListening } = useDesk();
  if (!client.can.dictate) return null;
  return <button type="button" className={className} {...stay} aria-pressed={listening} disabled={listening} onClick={async () => {
    setListening(true);
    try { const text = await client.dictate(); if (text?.trim()) onText(text.trim()); }
    catch (error) { say((error as Error).message || "Ri couldn’t listen just now."); }
    finally { setListening(false); }
  }}><MicIcon />Talk</button>;
}
export function Menu({ label, children }: { label: string; children(close: () => void): React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null), id = useId();
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); box.current?.querySelector("button")?.focus(); } };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", escape, true); };
  }, [open]);
  return <div className="menu" ref={box}>
    <button type="button" className="round" aria-label={label} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}><MoreIcon size={22} /></button>
    {open && <div className="menu-items" id={id}>{children(() => setOpen(false))}</div>}
  </div>;
}
export const Trouble = ({ children, retry }: { children: React.ReactNode; retry?(): void }) => <p className="trouble" role="alert">{children}{retry && <> <button type="button" className="link" onClick={retry}>Try again</button></>}</p>;
