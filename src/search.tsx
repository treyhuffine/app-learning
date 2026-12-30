import React, { useEffect, useState } from "react";
import { Link } from "react-router";
import { count, dayOf } from "./dates";
import { useDesk } from "./desk";
import type { NoteWithSource } from "./drafts";
import { CloseIcon, SearchIcon } from "./icons";
import { NoteRow } from "./note-row";
import { Cover, Trouble } from "./parts";
import { roots } from "./roots";
import { useKept } from "./use-kept";

/** The field at the top of every page. What it finds takes the page's place, and clearing it brings the page back. */
export function Search({ placeholder, about, sourceless, children }: { placeholder: string; about?: string; sourceless?: boolean; children: React.ReactNode }) {
  const [typed, setTyped] = useState(""), [query, setQuery] = useState("");
  useEffect(() => { const timer = setTimeout(() => setQuery(typed.trim()), 180); return () => clearTimeout(timer); }, [typed]);
  const asked = !!typed.trim();
  return <>
    <label className="search"><SearchIcon size={19} /><input type="search" value={typed} maxLength={200} placeholder={placeholder} aria-label={placeholder} autoComplete="off" enterKeyHint="search" data-search
      onChange={(event) => setTyped(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape" && typed) { event.stopPropagation(); setTyped(""); } }} />
      {typed && <button type="button" aria-label="Clear" onClick={() => setTyped("")}><CloseIcon size={17} /></button>}</label>
    {asked ? <Results query={query} about={about} sourceless={sourceless} /> : children}
  </>;
}
function Results({ query, about, sourceless }: { query: string; about?: string; sourceless?: boolean }) {
  const { library } = useDesk();
  const [limit, setLimit] = useState(40);
  const { data, error, refresh } = useKept<{ notes: NoteWithSource[]; more: boolean }>("list_notes", { query, limit, ...(about ? { sourceId: about } : {}), ...(sourceless ? { sourceless } : {}) }, { enabled: !!query });
  const words = roots(query);
  const named = about || sourceless || !words.length ? [] : library?.sources.filter((source) => words.every((word) => `${source.title} ${source.author}`.toLowerCase().replace(/’/g, "'").includes(word))).slice(0, 5) ?? [];
  if (error && !data) return <Trouble retry={() => void refresh()}>{error}</Trouble>;
  if (!data) return <p className="none" role="status">Looking…</p>;
  return <div className="results">
    {named.map((source) => <Link className="line" to={`/sources/${source.id}`} key={source.id}><Cover source={source} /><span><b>{source.title}</b><i>{[source.author, count(source.notes, "note")].filter(Boolean).join(", ")}</i></span></Link>)}
    {data.notes.map((note) => <NoteRow key={note.id} note={note} when={dayOf(note.notedAt)} named={!about} />)}
    {!data.notes.length && !named.length && <p className="none">{words.length > 1 ? "Nothing has all of those words. Try fewer." : "Nothing has that word."}</p>}
    {data.more && limit < 100 && <button type="button" className="more" onClick={() => setLimit(100)}>Show more</button>}
    {data.more && limit >= 100 && <p className="none">These are the newest {limit}. Add a word to find older ones.</p>}
  </div>;
}
