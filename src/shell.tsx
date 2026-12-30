import React, { useEffect, useLayoutEffect } from "react";
import { Link, useLocation } from "react-router";
import { useAppClient } from "@app-builder/core/react";
import { Desk, useDesk } from "./desk";
import { ClockIcon, GearIcon, LibraryIcon, PenIcon } from "./icons";
import { NoteSheet } from "./note-form";
import { Cover } from "./parts";
import { Reading } from "./reading";

/** Every screen sits in here, and the note sheet and the open page lie over it. */
export function Shell({ children }: { children: React.ReactNode }) {
  const client = useAppClient(), { pathname } = useLocation();
  useLayoutEffect(() => {
    if (client.embedded) return;
    // At its own address it follows the computer or phone. Inside Ri it follows Ri.
    const dark = matchMedia("(prefers-color-scheme: dark)");
    const follow = () => { document.documentElement.dataset.theme = dark.matches ? "dark" : "light"; };
    follow(); dark.addEventListener("change", follow);
    return () => dark.removeEventListener("change", follow);
  }, [client.embedded]);
  if (pathname.startsWith("/oauth")) return <>{children}</>;
  return <Desk><Frame>{children}</Frame></Desk>;
}
function Frame({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation(), { writing, pageShown, openNote, page, showPage, toast } = useDesk();
  const over = !!writing || pageShown;
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented || over || document.querySelector("[role=dialog]")) return;
      if ((event.target as HTMLElement).closest?.("input, textarea, select, [contenteditable]")) return;
      if (event.key === "n") { event.preventDefault(); openNote(); }
      if (event.key === "/") { event.preventDefault(); document.querySelector<HTMLInputElement>("[data-search]")?.focus(); }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [over, openNote]);
  const library = pathname.startsWith("/library") || pathname.startsWith("/sources") || pathname.startsWith("/thoughts");
  const open = page?.filled ? page : null;
  // With a page open, the button is the way back to it.
  const note = <button type="button" className="note-button" onClick={() => open ? showPage() : openNote()} aria-label={open ? `Back to your page${open.source ? ` on ${open.source.title}` : ""}` : "Write a note"}>
    {open?.source ? <Cover source={open.source} size="chip" /> : <PenIcon size={19} />}<span>Note</span></button>;
  const tabs = <><Link to="/" aria-current={pathname === "/" ? "page" : undefined}><ClockIcon size={23} />Timeline</Link><Link to="/library" aria-current={library ? "page" : undefined}><LibraryIcon size={23} />Library</Link></>;
  return <><div className="frame" inert={over}>
      <nav className="side" aria-label="Learning"><b>Learning</b>{tabs}{note}<Link to="/settings" className="low" aria-current={pathname === "/settings" ? "page" : undefined}><GearIcon size={21} />Settings</Link></nav>
      <div className="main">{children}</div>
      <nav className="tabs" aria-label="Learning">{tabs}{note}</nav>
    </div>
    <Reading />
    <NoteSheet />
    <div className="toast" role="status">{toast && <span>{toast}</span>}</div></>;
}
