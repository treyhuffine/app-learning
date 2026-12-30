import React from "react";
import { Links, Meta, Outlet, Scripts, redirect, useLoaderData, useLocation, type LoaderFunctionArgs } from "react-router";
import { AppProvider } from "@app-builder/core/react";
import { loadAppPage } from "@app-builder/core/ssr";
import { application } from "./app";
import { appConfig } from "../app.config";
import { Shell } from "./shell";
import "./styles.css";

export async function loader({ request, context }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const source = /^\/sources\/([0-9a-f-]{36})$/.exec(url.pathname)?.[1];
  // What the first screen shows, so it's there with the page.
  const reads = [{ name: "list_library" }, ...(url.pathname === "/" ? [{ name: "list_timeline" }] : []), ...(source ? [{ name: "read_source", input: { id: source, limit: 500 } }] : [])];
  const state = await loadAppPage(application, context.platform, request, reads)
    // A source that's gone, or never was. The screen says so.
    .catch(() => loadAppPage(application, context.platform, request, reads.slice(0, 1)));
  if (state.viewer && url.pathname === "/login" && url.searchParams.has("response_type")) throw redirect("/api/auth/mcp/authorize" + url.search);
  return state;
}
/** Each screen asks for its own news as it opens, so moving between them doesn't load the page again. */
export const shouldRevalidate = () => false;
export function headers() { return { "Cache-Control": "private, no-store", "Vary": "Cookie, Authorization" }; }
export function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en" data-rendering="ssr"><head><meta charSet="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" /><title>{appConfig.name}</title><Meta /><Links /><link rel="manifest" href="/manifest.webmanifest" /><link rel="icon" href="/icon.svg" /></head><body>{children}<Scripts /></body></html>;
}
export default function Root() {
  const state = useLoaderData<typeof loader>();
  const location = useLocation();
  return <AppProvider config={appConfig} initialState={state} url={location.pathname + location.search}><Shell><Outlet /></Shell></AppProvider>;
}
