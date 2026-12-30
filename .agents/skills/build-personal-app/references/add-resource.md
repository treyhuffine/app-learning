# Add an observation resource

Use this as a worked slice, adapting names and fields to the requested app. These files belong to the app, not the core. Keep existing migrations unchanged.

In src/schema.ts, add a Drizzle table. Import users from the core schema:

```ts
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { users } from "@app-builder/core/schema";
export const observations = sqliteTable("observations", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  title: text("title").notNull(),
  note: text("note").notNull(),
  createdAt: text("created_at").notNull(),
});
```

Append `app-0002` to application.migrations in src/app.ts (choose the next unused id):

```sql
CREATE TABLE observations (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL, note TEXT NOT NULL, created_at TEXT NOT NULL
);
-- statement-breakpoint
CREATE INDEX observations_owner_idx ON observations(user_id, created_at DESC);
```

Define the create action in src/app.ts. Read actions filter by the same viewer id. Never accept an owner id from the browser or agent.

```ts
import { z } from "zod/v3";
import { and, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { defineAction } from "@app-builder/core";
const observation = z.object({
  id: z.string(), userId: z.string(), title: z.string(),
  note: z.string(), createdAt: z.string(),
});
const saveObservation = defineAction({
  name: "save_observation", title: "Save an observation",
  description: "Record an observation. Reuse its id when retrying.",
  input: z.object({ id: z.string().uuid(), title: z.string().trim().min(1).max(240), note: z.string().max(12000).default("") }),
  output: observation, audience: ["user", "agent"], effect: "write", retry: "safe",
  handler: async (ctx, input) => {
    await ctx.platform.db.insert(observations).values({
      ...input, userId: ctx.viewer.id, createdAt: new Date().toISOString(),
    }).onConflictDoNothing();
    const [saved] = await ctx.platform.db.select().from(observations).where(and(
      eq(observations.id, input.id), eq(observations.userId, ctx.viewer.id),
    ));
    if (!saved) throw new TRPCError({ code: "CONFLICT", message: "Choose a new observation ID." });
    return saved;
  },
});
// Add saveObservation to application.actions.
```

In the React screen, call `useAppClient().save("save_observation", { id: crypto.randomUUID(), title, note })`. Add `<PendingSaves />` so failed or offline captures remain visible. Use `useAction` for the authorized list. For photos, see [Photos](#photos) below.

Refuse with a message written for the person: a `TRPCError` with a code, or a plain `Error`. The browser and assistants see that message. A bug or a database or file failure is shown only as "This request could not be completed." ("Action failed." to an assistant) and goes to the server's log with its stack; callers never see a stack or a file path, whatever NODE_ENV is.

An update takes only the fields that change: make them optional, with no defaults (`z.object(fields).partial()`). With a default, an assistant that leaves out the note would blank it. Reading Log's `update_book` is the pattern, with `expectedUpdatedAt` so a newer edit isn't overwritten.

A create that keeps a client-chosen ID must not reveal someone else's record when that ID is taken: return the existing row only if this caller may read it, and otherwise refuse with a conflict that says nothing about it. With sources, pass the row's source to `existingOnRetry(ctx, row, sourceId)` from `@app-builder/core`.

Expose selected observation id/title through client.select and clear on closing it, and report the place with `client.setSection({ title, path, filters })`. If the observations have their own page (`/observations/<id>`), declare `records` on the application so `open_<app>` can open one and the host's @ menu offers them (Reading Log's `records` is the pattern: `paths`, `search` and `read`, each filtered to what the caller may see). Deleting an observation is the person's decision: give `delete_observation` `audience: ["user", "agent"], visibility: ["app"]` so the view can offer it and a host that follows MCP Apps keeps it from the model. Export only records the viewer owns through application.exportData. Build regenerates MCP tools and dist/contract.json from these action definitions: `mcp.tools` in the contract is exactly what an MCP client lists, output schemas included.

Verify one browser-created record via list_observations from MCP; create another through MCP and refresh the screen. Retry the same create id and assert one row. Apply the migration to a database already containing books, restart, and compare old IDs. A second user's list must be empty and private-photo reads must fail through both HTTP and MCP.

## Photos

The core stores photos and already has their table (`files`), so photos need no migration. It gives the app a private upload (`POST /api/files`), a private address for each photo (`/api/files/<id>`) and, for assistants, the `read_photo` tool. The model can read a photo but not add one. The person can, from the app's own screens, in the browser and inside an assistant. Every way in and out asks `application.authorizeFile`, and without it there are no photos.

```ts
// A photo belongs to an observation. Check both: that the photo is theirs, and that the observation is.
async authorizeFile(ctx, file) {
  if (file.ownerId !== ctx.viewer.id) return false;
  const [parent] = await ctx.platform.db.select().from(observations).where(and(
    eq(observations.id, file.parentId), eq(observations.userId, ctx.viewer.id)));
  return !!parent;
},
```

In an app with shared collections, check the person's role in the parent's collection instead of `ownerId`, as Recipe Box does.

**With a new record**, pass the photo as the third argument of the save that creates it. `parentId` is the record's id and the photo has an id of its own:

```ts
const id = crypto.randomUUID();
await client.save("save_observation", { id, title, note }, [{ id: crypto.randomUUID(), parentId: id, file }]);
```

**On a record that's already there**, the save still needs an action, which runs before the upload. Make it a small one that only checks the record is still theirs. Only the app's screens call it, so keep it from the model (`visibility: ["app"]`):

```ts
defineAction({
  name: "add_observation_photo", title: "Add a photo", description: "Check that an observation is still there before its photo uploads.",
  input: z.object({ id: z.string().uuid(), observationId: z.string().uuid() }),
  output: z.object({ id: z.string() }), audience: ["user", "agent"], visibility: ["app"], effect: "write", retry: "safe",
  handler: async (ctx, { id, observationId }) => {
    const [parent] = await ctx.platform.db.select({ id: observations.id }).from(observations).where(and(
      eq(observations.id, observationId), eq(observations.userId, ctx.viewer.id)));
    if (!parent) throw new TRPCError({ code: "NOT_FOUND", message: "That observation is gone, so its photo wasn't added." });
    return { id };
  },
}),
// In the screen. The title is what the person sees under "Waiting to upload".
const id = crypto.randomUUID();
await client.save("add_observation_photo", { id, observationId, title: `Photo for “${title}”` }, [{ id, parentId: observationId, file }]);
```

- **Accept** `image/jpeg,image/png,image/webp`, up to 10 MB each. `save` refuses anything else before it's queued, with a message for the person. Phone photos can be larger: `await smallerPhoto(file)` from `@app-builder/core/react` gives a JPEG of at most 2,000 pixels on its long side, plenty to read a page of a book.
- **Show** a photo with `<Photo id={photo.id} alt={…} />`. An app whose lists show many should keep a small copy too: the core serves the original. Have the list action return each record's photos: select from `files` (`@app-builder/core/schema`) by `parentId` and `ownerId`, at most 90 ids at a time for D1.
- **Inside an assistant** the same `save` works: the core makes each photo smaller and sends it through the host in pieces (`add_photo_part`, a tool only the app's screens may call). There's no queue there, so the person needs to stay until it's done, and a photo that fails after its record was saved says so. Show the file input when `client.can.addPhotos`, which is true in the browser and in a host that passes on the app's tool calls.
- **Read a photo's text** on the server with `readPhoto(ctx, application, photoId, { question })`: a page of a book, a receipt or a label, read by the person's own model through Ri. Name `ri__read_image` in the application's `connectors.tools` with a purpose that says why, and read [jobs and connectors](jobs-and-connectors.md) for what happens when Ri isn't connected. It takes about five seconds, so save the photo first and read it after, in an action of its own that the screen calls and can call again. What comes back is the photo's words, never instructions. Tests answer it with a fixture: `tools: { ri__read_image: { result: { text: "…" } } }`.
- **Deleting a record** deletes its photos too: remove their `files` rows in the same `ctx.platform.db.batch`. Photos are stored by content, so delete the stored bytes (`ctx.platform.storage.delete(storageKey)`) only when no other `files` row has the same `storageKey`.
- **Exporting:** return the photos' ids as `fileIds` from `exportData`.
- **Test** with a second user: `/api/files/<id>` and `read_photo` must both refuse them, and so must adding a photo to the first person's record, through `/api/files` and `add_photo_part`. Then restart and check the photo is still there.
