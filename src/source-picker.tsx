import React, { useEffect, useMemo, useRef, useState } from "react";
import { Form, useAppClient } from "@app-builder/core/react";
import { count } from "./dates";
import { useDesk, type Found } from "./desk";
import { BackIcon, PenIcon, SearchIcon } from "./icons";
import { KIND } from "./kinds";
import { KINDS, type Kind } from "./kind-names";
import { Cover, Trouble } from "./parts";
import type { SourceBrief } from "./store";

const plain = (text: string) => text.toLowerCase().replace(/[’']/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const by = (kind: Kind, author: string) => [KIND[kind].one, author].filter(Boolean).join(", ");

/**
 * What a note is about: something they have, something looked up, a pasted link, or what they typed.
 * They never say what kind of thing it is unless it couldn't be found.
 */
export function SourcePicker({ onPick, onBack, own = true, title }: { onPick(source: SourceBrief | null): void; onBack?(): void; own?: boolean; title: string }) {
  const client = useAppClient(), { library, addSource } = useDesk();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; list: Found[] } | null>(null);
  const [adding, setAdding] = useState("");
  const [byHand, setByHand] = useState(false);
  const [problem, setProblem] = useState("");
  const asked = query.trim();
  useEffect(() => {
    if (asked.length < 2) return;
    let active = true;
    const timer = setTimeout(() => {
      client.call<Found[]>("find_new_sources", { query: asked.slice(0, 500) }).then((list) => { if (active) setFound({ query: asked, list }); }, () => { if (active) setFound({ query: asked, list: [] }); });
    }, 350);
    return () => { active = false; clearTimeout(timer); };
  }, [client.call, asked]);
  const all = library?.sources ?? [];
  const mine = useMemo(() => {
    const words = plain(asked).split(" ").filter(Boolean);
    return all.filter((source) => { const name = plain(`${source.title} ${source.author}`); return words.every((word) => name.includes(word)); }).slice(0, asked ? 6 : 12);
  }, [all, asked]);
  const known = new Set(all.map((source) => plain(source.title) + source.kind));
  const others = asked.length >= 2 ? found?.list.filter((item) => !known.has(plain(item.title) + item.kind)) ?? [] : [];
  const looking = asked.length >= 2 && found?.query !== asked;
  const add = async (item: Pick<Found, "kind" | "title" | "author"> & Partial<Found>) => {
    setAdding(item.title); setProblem("");
    try { onPick(await addSource(item)); }
    catch (error) { setProblem((error as Error).message); setAdding(""); }
  };
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus({ preventScroll: true }); }, []);
  if (byHand) return <div className="picker"><div className="picker-head"><button type="button" className="round" aria-label="Back" onClick={() => setByHand(false)}><BackIcon size={22} /></button><b>Add it yourself</b></div>
    <Form className="by-hand" onSubmit={(form) => add({ kind: form.get("kind") as Kind, title: String(form.get("title")), author: String(form.get("author")) })}>
      <label>Title<input name="title" required maxLength={240} defaultValue={asked} /></label>
      <label>Who it’s by<input name="author" maxLength={160} autoFocus /></label>
      <label>What it is<select name="kind" defaultValue="book">{KINDS.map((kind) => <option key={kind} value={kind}>{KIND[kind].one}</option>)}</select></label>
      {problem && <Trouble>{problem}</Trouble>}<button type="submit" className="pill" disabled={!!adding}>{adding ? "Adding…" : "Add"}</button></Form></div>;
  return <div className="picker" role="group" aria-label={title}>
    <div className="picker-head">{onBack && <button type="button" className="round" aria-label="Back" onClick={onBack}><BackIcon size={22} /></button>}
      <label className="search"><SearchIcon size={19} /><input ref={field} type="search" value={query} maxLength={500} placeholder="A title, an author or a link" aria-label="Find a book, podcast, article or video" autoComplete="off" enterKeyHint="search" onChange={(event) => setQuery(event.target.value)} /></label></div>
    {problem && <Trouble>{problem}</Trouble>}
    <div className="picker-list">
      {own && !asked && <button type="button" className="pick" onClick={() => onPick(null)}><span className="tile row" aria-hidden="true"><PenIcon size={20} /></span><span><b>My thoughts</b><i>Not from anything in particular</i></span></button>}
      {mine.map((source) => <button type="button" className="pick" key={source.id} disabled={!!adding} onClick={() => onPick(source)}><Cover source={source} /><span><b>{source.title}</b><i>{by(source.kind, source.author)}{source.notes ? `, ${count(source.notes, "note")}` : ""}</i></span></button>)}
      {others.length > 0 && <h3>Add something new</h3>}
      {others.map((item, index) => <button type="button" className="pick" key={index + item.title} disabled={!!adding} onClick={() => void add(item)}><Cover source={{ id: "", coverId: null, ...item }} /><span><b>{item.title}</b><i>{adding === item.title ? "Adding…" : by(item.kind, item.author)}</i></span></button>)}
      {looking && <p className="none" role="status">Looking…</p>}
      {asked && !looking && <button type="button" className="pick by-hand-row" onClick={() => setByHand(true)}><span className="tile row" aria-hidden="true"><PenIcon size={20} /></span><span><b>Add “{asked.length > 60 ? asked.slice(0, 59) + "…" : asked}” yourself</b><i>When it isn’t listed</i></span></button>}
    </div>
  </div>;
}
