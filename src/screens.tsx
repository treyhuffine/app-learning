import React from "react";
import { Route, Routes } from "react-router";
import { ConnectionSettings, ConsentScreen } from "@app-builder/core/react";
import { NotesCard } from "./cards";
import { Library, Shelves } from "./library";
import { Shell } from "./shell";
import { SourcePage, Thoughts } from "./source-page";
import { Timeline } from "./timeline";

/** Cards for the app's show_* tools. Anything else in an assistant draws the whole app. */
export const viewCards = { show_notes: NotesCard };

export function AppScreens() {
  return <Shell><Routes>
    <Route path="/" element={<Timeline />} />
    <Route path="/library" element={<Library />} />
    <Route path="/library/:kind" element={<Shelves />} />
    <Route path="/sources/:id" element={<SourcePage />} />
    <Route path="/thoughts" element={<Thoughts />} />
    <Route path="/settings" element={<ConnectionSettings />} />
    <Route path="/oauth/consent" element={<ConsentScreen />} />
    <Route path="*" element={<Timeline />} />
  </Routes></Shell>;
}
