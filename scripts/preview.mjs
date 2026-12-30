// A fictional preview: Learning with an invented library, in a disposable data folder. Every book,
// person and note below is made up.
//
//   pnpm preview            (then open the address it prints)
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appConfig } from "../app.config.ts";

const dataDir = process.env.APP_DATA_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "learning-preview-"));
const port = Number(process.env.PORT ?? appConfig.port);
const origin = `http://127.0.0.1:${port}`;
console.log(`Fictional preview. Data: ${dataDir} (disposable)`);
const child = spawn("pnpm", ["exec", "app-builder", "dev"], { stdio: "inherit", env: { ...process.env, PORT: String(port), APP_DATA_DIR: dataDir } });
child.on("exit", (code) => process.exit(code ?? 0));

const run = async (name, input) => {
  const response = await fetch(`${origin}/api/trpc/run`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ name, input }) });
  if (!response.ok) throw new Error(`${name}: ${response.status} ${await response.text()}`);
  return (await response.json()).result?.data;
};
for (let attempt = 0; attempt < 600; attempt++) {
  try { if ((await fetch(`${origin}/api/health`)).ok) break; } catch { /* starting */ }
  await new Promise((resolve) => setTimeout(resolve, 200));
}
const ago = (days, hour = 9) => { const at = new Date(Date.now() - days * 86_400_000); at.setHours(hour, 0, 0, 0); return at.toISOString(); };
const LIBRARY = [
  { kind: "book", title: "The Practice of Looking", author: "Ada Example", notes: [
    [1, "", "Attention is a habit before it is a talent.", "41"],
    [1, "I look longest at things I expect to be tested on. Try it with something nobody will ask about.", ""],
    [6, "Draw it badly first. Drawing shows you what you skipped.", ""],
  ] },
  { kind: "podcast", title: "Why gardens fail in June", author: "Slow Weather", notes: [
    [3, "Water less often and for longer, so roots go looking.", ""],
    [3, "", "Most plants are not thirsty. They are shallow."],
  ] },
  { kind: "article", title: "A short history of the paper map", author: "example.com", notes: [[9, "Every map leaves something out on purpose. Ask what, and for whom.", ""]] },
  { kind: "chat", title: "How tides work", author: "", notes: [[12, "", "There are two high tides a day because the water bulges on both sides of the planet."]] },
];
try {
  if (!(await run("list_sources", {})).length) {
    for (const { notes, ...source } of LIBRARY) {
      const { id: sourceId } = await run("save_source", { id: crypto.randomUUID(), ...source });
      for (const [days, mine, theirs, page] of notes) await run("save_note", { id: crypto.randomUUID(), sourceId, mine, theirs, ...(page ? { page } : {}), notedAt: ago(days) });
    }
    await run("save_note", { id: crypto.randomUUID(), mine: "I remember what I explain to somebody the same day.", notedAt: ago(2, 20) });
    console.log(`Filled in a fictional library at ${origin}`);
  }
} catch (error) {
  console.error(`Couldn't fill in the preview: ${error.message}`);
}
