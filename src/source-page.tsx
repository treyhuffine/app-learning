import React, { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { AskInChat, ExternalLink, Form, Modal, useAppClient } from "@app-builder/core/react";
import { count, dayOf, inSentence, useHere } from "./dates";
import { useDesk, useDrafts, type Listed } from "./desk";
import { PenIcon } from "./icons";
import { KIND } from "./kinds";
import { KINDS } from "./kind-names";
import { Back } from "./library";
import { NoteRow, NotSaved, onTheirWay } from "./note-row";
import { Cover, Menu, Trouble } from "./parts";
import { Search } from "./search";
import type { Note, Sitting } from "./store";
import { refreshAll, useKept } from "./use-kept";

type Read = { source: Omit<Listed, "notes"> | null; notes: Note[]; sittings: Sitting[]; total: number };

export const SourcePage = () => { const { id } = useParams(); return id ? <Everything key={id} id={id} /> : <Thoughts />; };
export const Thoughts = () => <Everything id={null} />;

/** Everything kept from one book, episode or article, or their own thoughts: the newest day first, each in the order it was written. */
function Everything({ id }: { id: string | null }) {
  const client = useAppClient(), here = useHere(), { page, showPage, startPage, setHere } = useDesk(), drafts = useDrafts();
  const [limit, setLimit] = useState(500);
  const { data, error, loading, refresh } = useKept<Read>("read_source", { id, limit });
  const source = data?.source ?? null, kind = source ? KIND[source.kind] : null;
  const title = source?.title ?? (id ? "" : "Your own thoughts");
  useEffect(() => { if (id && !source) return; setHere(source); return () => setHere(undefined); }, [id, source, setHere]);
  useEffect(() => { if (!title) return; client.setSection({ title, path: id ? `/sources/${id}` : "/thoughts" }); client.select(id ? { id, title } : null); return () => client.select(null); }, [client.setSection, client.select, id, title]);
  if (error && !data) return <div className="screen"><Back to="/library">Library</Back><Trouble retry={() => void refresh()}>{error}</Trouble></div>;
  const known = new Set(data?.notes.map((note) => note.id));
  const notes = [...onTheirWay(drafts).filter((note) => !known.has(note.id) && note.sourceId === id), ...(data?.notes ?? [])].filter((note) => note.mine || note.theirs || note.photoId);
  const open = page && (page.source?.id ?? null) === id && page.filled;
  const sat = new Map(data?.sittings.map((sitting) => [sitting.id, sitting]));
  // One stretch of reading stays together, even past midnight.
  const groups: { key: string; at: string; minutes: number | null; notes: Note[] }[] = [];
  for (const note of notes) {
    const sitting = note.sittingId ? sat.get(note.sittingId) : undefined, at = sitting?.activeAt ?? note.notedAt, key = sitting?.id ?? dayOf(at);
    const group = groups.find((item) => item.key === key);
    if (group) group.notes.push(note); else groups.push({ key, at, minutes: sitting?.minutes ?? null, notes: [note] });
  }
  for (const group of groups) if (sat.has(group.key)) group.notes.sort((a, b) => a.position - b.position);
  return <div className="screen">
    <Back to="/library">Library</Back>
    <header className="source-head">{id && <Cover source={source} size="page" />}<div>
      <h1>{title}</h1>{source?.author && <p>{source.author}</p>}
      {here && data && <p>{count(notes.length > data.total ? notes.length : data.total, "note")}{source?.finishedAt ? `, finished ${inSentence(dayOf(source.finishedAt))}` : ""}</p>}
      <div className="source-does">{data && <button type="button" className="pill" onClick={() => open ? showPage() : startPage(source)}>{open ? "Back to your page" : kind?.start ?? "Write"}</button>}
        {source && <SourceMenu source={source} notes={data!.total} />}</div></div></header>
    <Search placeholder={source ? `Search this ${source.kind === "other" ? "one" : source.kind === "chat" ? "chat" : KIND[source.kind].one.toLowerCase()}` : "Search your thoughts"} about={id ?? undefined} sourceless={!id}>
      {here && <NotSaved about={id} />}
      {here && groups.map((group, index) => <section key={group.key}>{(index === 0 || dayOf(groups[index - 1].at) !== dayOf(group.at) || group.minutes) && <h2 className="day">{dayOf(group.at)}{group.minutes ? `, ${count(group.minutes, "minute")}` : ""}</h2>}
        {group.notes.map((note) => <NoteRow key={note.id} named={false} note={{ ...note, source }} />)}</section>)}
      {here && data && !loading && !notes.length && <p className="none">{id ? "Nothing written yet." : "Thoughts of your own show up here."}</p>}
      {data && data.total > data.notes.length && limit < 1000 && <button type="button" className="more" onClick={() => setLimit(1000)}>Show all {data.total}</button>}
      {source && notes.length > 0 && <div className="ask"><AskInChat className="pill soft" question={`What are the main things I took from “${source.title}”?`}>Ask about these notes</AskInChat></div>}
    </Search>
  </div>;
}
function SourceMenu({ source, notes }: { source: Omit<Listed, "notes">; notes: number }) {
  const client = useAppClient(), navigate = useNavigate(), { say, forgetSource } = useDesk();
  const [showing, setShowing] = useState<"edit" | "delete" | null>(null);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const run = async (work: () => Promise<void>) => { setBusy(true); setProblem(""); try { await work(); } catch (error) { setProblem((error as Error).message); say((error as Error).message); } finally { setBusy(false); } };
  const change = (changes: Record<string, unknown>) => client.call("update_source", { id: source.id, ...changes }).then(refreshAll);
  const close = () => { setShowing(null); setProblem(""); };
  return <><Menu label="More">{(shut) => <>
      {source.kind !== "chat" && <button type="button" disabled={busy} onClick={() => { shut(); void run(async () => { await change({ finished: !source.finishedAt }); say(source.finishedAt ? "Back in the middle of it" : "Finished"); }); }}>{source.finishedAt ? "Not finished after all" : "Mark as finished"}</button>}
      <button type="button" onClick={() => { shut(); setShowing("edit"); }}>Correct the details</button>
      {source.url && <ExternalLink href={source.url}>Open the original</ExternalLink>}
      <button type="button" className="danger" onClick={() => { shut(); setShowing("delete"); }}>Delete</button></>}</Menu>
    {showing === "edit" && <Modal open onOpenChange={close} title="Correct the details"><Form onSubmit={(form) => run(async () => { await change({ title: String(form.get("title")).trim(), author: String(form.get("author")).trim(), kind: form.get("kind") }); close(); })}>
      <label>Title<input name="title" required maxLength={240} defaultValue={source.title} /></label><label>{KIND[source.kind].author}<input name="author" maxLength={160} defaultValue={source.author} /></label>
      <label>What it is<select name="kind" defaultValue={source.kind}>{KINDS.map((kind) => <option key={kind} value={kind}>{KIND[kind].one}</option>)}</select></label>
      {problem && <Trouble>{problem}</Trouble>}<button type="submit" className="pill" disabled={busy}>{busy ? "Saving…" : "Save"}</button></Form></Modal>}
    {showing === "delete" && <Modal open onOpenChange={close} title={`Delete “${source.title}”?`}><p className="say">{notes ? `Its ${count(notes, "note")} ${notes === 1 ? "goes" : "go"} too. This can’t be undone.` : "It has no notes."}</p>
      {problem && <Trouble>{problem}</Trouble>}<div className="two"><button type="button" className="pill soft" onClick={close}>Keep it</button><button type="button" className="pill danger" disabled={busy} onClick={() => void run(async () => { await client.call("delete_source", { id: source.id, notes }); forgetSource(source.id); navigate("/library", { replace: true }); refreshAll(); say("Deleted"); })}>{busy ? "Deleting…" : "Delete"}</button></div></Modal>}</>;
}
