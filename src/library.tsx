import React, { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { Modal, useAppClient } from "@app-builder/core/react";
import { count, dayOf, inSentence, useHere } from "./dates";
import { inTheMiddle, useDesk, type Library as Everything, type Listed } from "./desk";
import { ChevronIcon, PenIcon, PlusIcon } from "./icons";
import { KIND, isKind } from "./kinds";
import type { Kind } from "./kind-names";
import { Cover, Trouble } from "./parts";
import { Search } from "./search";
import { SourcePicker } from "./source-picker";
import { useKept } from "./use-kept";

const path = (source: { id: string }) => `/sources/${source.id}`;
const last = (source: Listed) => `${count(source.notes, "note")}${source.notes ? `, last ${inSentence(dayOf(source.usedAt))}` : ""}`;

export function Library() {
  const client = useAppClient(), here = useHere(), { page, showPage } = useDesk();
  const { data, error, loading, refresh } = useKept<Everything>("list_library");
  useEffect(() => client.setSection({ title: "Library", path: "/library" }), [client.setSection]);
  const of = (kind: Kind) => data?.sources.filter((source) => source.kind === kind) ?? [];
  const middle = data?.sources.filter(inTheMiddle).filter((source) => source.kind === "book" || source.id === page?.source?.id).slice(0, 4) ?? [];
  const books = of("book"), shows = [...new Map(of("podcast").map((episode) => [episode.author || episode.title, episode] as const).reverse()).values()].reverse();
  const others = (["article", "video", "chat", "other"] as const).map((kind) => ({ kind, list: of(kind) })).filter((item) => item.list.length);
  return <div className="screen">
    <header className="screen-head"><h1>Library</h1><AddSource /></header>
    <Search placeholder="Search your notes">
      {error && !data && <Trouble retry={() => void refresh()}>{error}</Trouble>}
      {here && middle.length > 0 && <><h2 className="day">In the middle of</h2>{middle.map((source) => {
        const open = page?.source?.id === source.id;
        const inside = <><Cover source={source} size="shelf" /><span><b>{source.title}</b><i>{source.author}</i><i>{open ? "Your page is open" : last(source)}</i></span></>;
        return open ? <button type="button" className="now" key={source.id} onClick={showPage}>{inside}</button> : <Link className="now" key={source.id} to={path(source)}>{inside}</Link>;
      })}</>}
      {books.length > 0 && <Shelf kind="book" number={books.length} list={books} to={path} />}
      {shows.length > 0 && <Shelf kind="podcast" number={of("podcast").length} list={shows} to={(episode) => of("podcast").filter((item) => item.author === episode.author).length > 1 ? `/library/podcast?by=${encodeURIComponent(episode.author)}` : path(episode)} />}
      {here && data && (others.length > 0 || data.thoughts.notes > 0) && <><h2 className="shelf-head">Everything else</h2>
        {others.map(({ kind, list }) => { const { many, Icon } = KIND[kind], names = [...new Set(list.map((item) => item.author || item.title))]; return <Link className="line" key={kind} to={`/library/${kind}`}><span className="tile row" aria-hidden="true"><Icon size={21} /></span><span><b>{many}</b><i>{names[0]}{names.length > 1 ? ` and ${count(names.length - 1, "other")}` : ""}</i></span><em>{list.length}</em></Link>; })}
        {data.thoughts.notes > 0 && <Link className="line" to="/thoughts"><span className="tile row" aria-hidden="true"><PenIcon size={21} /></span><span><b>Your own thoughts</b><i>{data.thoughts.last ? `Last one ${inSentence(dayOf(data.thoughts.last))}` : ""}</i></span><em>{data.thoughts.notes}</em></Link>}</>}
      {here && !loading && data && !data.sources.length && !data.thoughts.notes && <div className="start"><h2>Nothing on the shelf yet</h2><p>Write a note about a book or a podcast and it’s here from then on. Or add what you’re reading now.</p></div>}
    </Search>
  </div>;
}
function Shelf({ kind, number, list, to }: { kind: Kind; number: number; list: Listed[]; to(source: Listed): string }) {
  return <section className="shelf"><Link className="shelf-head" to={`/library/${kind}`}><h2>{KIND[kind].many}</h2><span>{number}<ChevronIcon size={17} /></span></Link>
    <div className="covers">{list.slice(0, 14).map((source) => <Link key={source.id} to={to(source)} aria-label={kind === "podcast" ? source.author || source.title : source.title}><Cover source={source} size="shelf" /></Link>)}</div></section>;
}
function AddSource() {
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  return <><button type="button" className="round" aria-label="Add a book or something else" onClick={() => setAdding(true)}><PlusIcon size={23} /></button>
    {adding && <Modal open onOpenChange={setAdding} title="Add to your library"><SourcePicker title="Add to your library" own={false} onPick={(source) => { setAdding(false); if (source) navigate(path(source)); }} /></Modal>}</>;
}

/** Everything of one kind: every book's cover, or a list. */
export function Shelves() {
  const { kind } = useParams(), [search] = useSearchParams(), by = search.get("by");
  const client = useAppClient(), here = useHere();
  const { data, error, refresh } = useKept<Everything>("list_library");
  const title = isKind(kind) ? by || KIND[kind].many : "Library";
  useEffect(() => client.setSection({ title, path: isKind(kind) ? `/library/${kind}` : "/library", ...(by ? { filters: { Show: by } } : {}) }), [client.setSection, title, kind, by]);
  if (!isKind(kind)) return <Library />;
  const list = data?.sources.filter((source) => source.kind === kind && (!by || source.author === by)) ?? [];
  return <div className="screen">
    <Back to="/library">Library</Back>
    <header className="screen-head"><h1>{title}</h1></header>
    {error && !data && <Trouble retry={() => void refresh()}>{error}</Trouble>}
    {here && (kind === "book" ? <div className="grid">{list.map((source) => <Link key={source.id} to={path(source)}><Cover source={source} size="shelf" /><b>{source.title}</b><i>{count(source.notes, "note")}</i></Link>)}</div>
      : list.map((source) => <Link className="line" key={source.id} to={path(source)}><Cover source={source} /><span><b>{source.title}</b><i>{[source.author, last(source)].filter(Boolean).join(", ")}</i></span></Link>))}
    {here && data && !list.length && <p className="none">{KIND[kind].empty}</p>}
  </div>;
}
export const Back = ({ to, children }: { to: string; children: React.ReactNode }) => <Link className="back" to={to}><ChevronIcon size={18} />{children}</Link>;
