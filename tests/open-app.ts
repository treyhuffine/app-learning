import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "@app-builder/core";
import { createTestConnection, openNodePlatform } from "@app-builder/core/node";
import { application } from "../src/app";

export const origin = "http://127.0.0.1:4310";
// Assistants are only offered the screens once there's a built one to draw.
export const learning = { ...application, viewHTML: "<!doctype html><html><body>view</body></html>" };
/** The app on a data folder of its own, and what its screens and an assistant would call. */
export async function open(work: (app: { run<T = never>(name: string, input?: unknown): Promise<T>; refuse(name: string, input?: unknown): Promise<string>; mcp(method: string, params: unknown): Promise<Record<string, never>>; platform: Awaited<ReturnType<typeof openNodePlatform>>["platform"]; request: ReturnType<typeof createApp>["request"] }) => Promise<void>) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "learning-test-"));
  const opened = await openNodePlatform(learning, { dataDir, localOwner: true, baseURL: origin });
  try {
    const app = createApp(learning, () => opened.platform);
    const send = async (name: string, input: unknown = {}) => {
      const response = await app.request(`${origin}/api/trpc/run`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, input }) });
      return { status: response.status, body: await response.json() as { result?: { data: unknown }; error?: { json?: { message: string }; message?: string } } };
    };
    const { accessToken } = await createTestConnection(opened.platform);
    await work({
      platform: opened.platform, request: app.request.bind(app) as never,
      async run<T>(name: string, input?: unknown) { const { status, body } = await send(name, input); assert.equal(status, 200, JSON.stringify(body)); return body.result!.data as T; },
      async refuse(name, input) { const { status, body } = await send(name, input); assert.notEqual(status, 200); return body.error?.json?.message ?? body.error?.message ?? ""; },
      async mcp(method, params) {
        const response = await app.request(`${origin}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer " + accessToken }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
        return (await response.json() as { result: Record<string, never> }).result;
      },
    });
  } finally { opened.close(); await fs.rm(dataDir, { recursive: true, force: true }); }
}
