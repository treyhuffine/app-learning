# Installing, changing and running an app

A running app uses a fixed build, and a change switches over only after its checks pass. People, agents and hosts such as Ri all use the commands on this page, so their output and exit codes are a fixed interface.

```
app-builder serve --install [<ref>] [--json] [--service launchd|systemd|process] [--health-timeout <seconds>]
app-builder change [<ref>] [--json] [--service …] [--health-timeout <seconds>]
app-builder upgrade [--core <kit checkout or core tarball>] [--json] [--service …] [--health-timeout <seconds>]
app-builder status [--json] [--service …]
app-builder start | stop | restart [--json] [--service …] [--health-timeout <seconds>]
app-builder logs [--lines <n>] [--since <time>] [--follow] [--change] [--json]
app-builder serve --uninstall [--service …]
```

**Run every command in the app's folder.** Inside an app, `app-builder` is `pnpm exec app-builder`. Apps created with `create` also have scripts with fixed names, so a caller needn't know the command's name:

| Script | Runs |
| --- | --- |
| `service:install` | `serve --install` |
| `change` | `change` |
| `upgrade` | `upgrade` |
| `status` | `status` |
| `restart` | `restart` |
| `logs` | `logs` |

Run them with `pnpm --silent run <script> <arguments>`, for example `pnpm --silent run status --json`. `--silent` keeps pnpm's own header out of the JSON.

**`--service`** picks the service manager. By default it's launchd on macOS and systemd on Linux. `--service process`, or `APP_SERVICE=process`, uses a plain background process instead; it must match the one the app was installed with.

**`--health-timeout <seconds>`** (1 to 3600) sets how long a started build may take to answer `/api/health`: at the rehearsal, the switch and a rollback, or for `start` and `restart`. Without it, `serve --install`, `change` and `upgrade` measure the wait (steps 5 and 8 below), and `start` and `restart` wait 60 seconds.

## Where things are

**The app's folder** is the working directory.
- It must be a git repository, or a folder inside one. `create` runs `git init` and writes a `.gitignore`.
- Commands only read the folder and take a copy of a commit from git. The folder an agent edits is never run.

**The data directory** is `APP_DATA_DIR`, or `~/.local/share/<app id>` by default. It holds:

| Path | What it is |
| --- | --- |
| `data.sqlite` | The database |
| `files/` | Photos |
| `secret` | The installation secret, which encrypts stored credentials |
| `config.env` | The service's settings |
| `server.log` | The service's output |
| `backups/` | Nightly backups and the snapshots taken before each change |
| `releases/<commit>-<time>` | One build per install, change or upgrade: an immutable copy of the commit (its first 12 characters) and the time it was built. Installing the same commit again makes a new build. |
| `releases/current` | A link to the build the service runs. The build it points at is never removed. |
| `releases/switch.json` | Present only while a change is switching, or after one was interrupted mid-switch (see [Interrupted switches](#interrupted-switches)) |
| `releases/change-<time>.log`, `releases/upgrade-<time>.log` | The full output of each install, change or upgrade (a refused one leaves none). An upgrade of an app that isn't installed writes no data directory: its log is `<app id>-upgrade-<time>.log` in the system's temporary folder, and it records no history. |
| `releases/history.jsonl` | Every install, change and upgrade result, newest last (`status` shows the last one) |

**The service** runs `releases/current/dist/server.mjs` with only `APP_DATA_DIR`, `APP_LOG_TIMESTAMPS=1` and `NODE_ENV=production` set; everything else comes from `config.env`. The check that starts a new build on a copy of the data uses production mode too; installing, type-checking and testing it don't. Its output goes to `server.log`, each line starting with its ISO time.
- On a Mac it's a launchd agent, `~/Library/LaunchAgents/local.<app id>.plist`, which starts at login and restarts if it stops. It has `ProcessType` `Interactive`: launchd throttles the CPU and I/O of an agent without one (`Standard` is the same as none), which made builds take minutes to start on a busy Mac.
- On Linux it's a systemd user unit, `~/.config/systemd/user/<app id>.service`.
- The kit owns the launchd and systemd definitions. `serve --install` writes one, and `change` and `upgrade` rewrite it at the switch whenever it differs from what `serve --install` would write now (one an earlier kit wrote, say). Edits made to it by hand are replaced then.
- Each definition records the version of its shape in a comment: `<!-- app-builder service definition 1 -->` in the plist, `# app-builder service definition 1` in the unit. A definition from before versions counts as 0. A command that finds a higher version than its own leaves the definition as it is, because it's the older command (an older core still in the app's `node_modules`, say), and rewriting would undo what the newer one set up, such as `ProcessType`. The `switch` step's `detail` and the result's `message` say so.
- `--service process`, or `APP_SERVICE=process`, runs a plain background process with a pid file. It's for tests and machines without a service manager.

## `serve --install [<ref>]`

The first install. Before anything else it's refused when another app installed on this computer (a launchd agent or systemd unit the kit wrote) answers on the same port, naming that app. It then runs the same steps as `change` (below), with three differences:
- It writes the service definition when it's missing. The definition runs the Node that ran the install (step 1), because the build's dependencies include native code built for it. When that Node's path is inside one version's folder (nvm, fnm, Volta, asdf, mise, nodenv, Homebrew's Cellar), the definition records a path that stays across updates and leads to the same binary, such as `/opt/homebrew/bin/node`, when there is one. When there isn't, as with nvm, the `switch` step's `detail` and the result's `message` say that removing that version stops the app, and how to move it: `serve --uninstall`, then `serve --install` with the Node to keep. Any other Node path, such as a Node Ri ships, is recorded as it is.
- It starts the service at the end.
- It records any of `APP_URL`, `APP_PREVIOUS_URLS`, `APP_HOST`, `APP_AUTH`, `PORT`, `APP_SECRET` and `APP_HUB_URL` that are set in the environment into `config.env`:
  - They're merged into the existing file: settings it doesn't name are kept.
  - An existing `APP_SECRET` is never replaced. The result's `switch` step says when one was kept.
  - The file is written only at the switch, after the checks and rehearsal pass. A refused or failed install leaves it byte for byte as it was, and a rollback puts the earlier file back.

`<ref>` is any git ref or commit, `HEAD` by default. Uncommitted changes are never installed, and the first step says so when there are any.

## `change [<ref>]`

Changes an installed app to the commit `<ref>` (default `HEAD`). The steps are:

1. **resolve.** Find the commit. Stop with exit code 64 if the folder isn't a git repository, the ref doesn't exist, the app isn't installed (use `serve --install`) or another change is running.

   Then choose the Node that installs, checks, builds and rehearses the build:
   - **An installed app** (launchd or systemd) uses the Node its service definition records, whatever Node is first on the shell's `PATH`. The build's native dependencies must be built for the Node that runs them, and a shell's default Node can change under you, for example after an app restart under nvm.
   - **Otherwise,** as on a first install, it's the Node running the command.

   That Node is put first on `PATH` for every step, and the rehearsal runs it. Stop with exit code 64 when it doesn't start (the service's Node was removed) or doesn't satisfy the commit's `engines.node`. The message says what to run instead. The step's `detail` names the Node, such as `3f2a9c1d0b7e, Node 24.2.0 from /opt/homebrew/bin/node (the service's)`.

   If that commit is already running and answering, and the service definition is what `serve --install` would write now, stop with outcome `unchanged`. A definition that differs makes the same commit go through every step into a new build, so a new definition only ever starts a checked build.
2. **copy.** `git archive` the commit into `releases/.staging-…`, away from the folder being edited. It becomes a new build, `releases/<commit>-<time>`, even when that commit was built before.
3. **install.** `pnpm install --frozen-lockfile --prefer-offline` in the copy. The lockfile must be committed, and so must `vendor/`, which holds the pinned core.
4. **typecheck, test, build.** `pnpm run typecheck`, `pnpm run test` and `pnpm run build` in the copy. A missing typecheck or test script is skipped; build is required. They run with:
   - a disposable, empty `APP_DATA_DIR`
   - `APP_CONNECTORS=fixtures`, so connectors use test data, never live accounts
   - `CI=1`
   - none of the live settings (`APP_URL`, `APP_SECRET`, `APP_HUB_URL`, `PORT`, …)
5. **rehearse.** Start the new build on a copy of the live data: a consistent copy of `data.sqlite`, plus hard links to `files/`. It uses a free port and fixture connectors. Starting runs its migrations, and `/api/health` must answer within 5 minutes. A build that stops is caught at once. The step's `detail` says how long it took to answer, such as `answered in 12 s`. The live data isn't touched.

   If any step up to here fails, nothing has changed, the running app keeps running, and the outcome is `checks_failed`.
6. **stop.** Write `releases/switch.json`, which names the previous build, the new one and the snapshot. Then stop the service and wait for its data lock to be released.
7. **snapshot.** Write `backups/change-<time>/data.sqlite`, a consistent copy of the database, a copy of `config.env`, and `change.json` with `{ previous, next, build, createdAt, database }`. When the service definition is to be rewritten, the definition as it is goes there too, as `service.plist` (launchd) or `service.unit` (systemd).
   - The snapshot includes sessions, connections and the encrypted hub token, so rolling back logs nobody out. It's as sensitive as the database itself (mode 600).
   - Photos aren't copied: files are stored by content and never changed.
8. **switch.** Write any new settings into `config.env`, point `releases/current` at the new build, rewrite the service definition when it differs from what `serve --install` would write now, and start the service. A rewrite is reported in this step's `detail`, naming the new Node and the old one when the Node changed; when its Node path is inside one version's folder, the `detail` and the result's `message` also carry the notice `serve --install` gives. Starting runs the migrations on the live data. `/api/health` must report the new build within the wait: three times what the rehearsal took, at least 1 minute and at most 10, since a busy computer starts the live build about as slowly as it started the copy. The step's `started` line says it, such as `waiting up to 60 s for it to answer`. Then `switch.json` is removed.
9. **rollback,** only if step 6, 7 or 8 failed. Stop the service, put the snapshot's `data.sqlite`, `config.env` and any service definition back, and point `current` at the previous build. Then `switch.json` is removed, and the previous build is started and checked with the same wait as step 8. The outcome is `rolled_back`.
   - **The snapshot is restored once.** `switch.json` goes before the previous build starts, so its writes from then on are never overwritten by a second restore, even if it's slow to answer or the command is killed while waiting.
   - **A previous build that hasn't answered by the end of the wait** is probably still starting. The outcome is still `rolled_back`, with `"answering":false` in the result and in `history.jsonl`, and the message says not to restore the snapshot. `status` shows when it answers.
   - **`rollback_failed`** means the previous build and its data couldn't be put back. `switch.json` stays, so the next command tries again.

A restore can't undo what already reached outside, such as a sent email.

Afterwards the command keeps the current and previous builds plus one more, the last five change snapshots and the last ten logs. It never removes the build `current` points at.

## Renaming an app

An app's data is kept by its id (`~/.local/share/<id>`), and its service is named by it (`local.<id>`). To rename an app, change `id` (and `name`) in `app.config.ts` and list the old id in `formerIds`, newest first. Then:

1. Uninstall the old id's service (`serve --uninstall` from a checkout still at the old id, or Remove in Ri). Its data stays.
2. `serve --install` the renamed app. When the new id has no data directory yet, it moves the former id's directory there first, with its records, keys and hub connection, and says so on stderr. It refuses, changing nothing, while the former id's service is still installed, so data never moves out from under a running app. `change` does the same.

With `APP_DATA_DIR` set, that directory is used as it is. The id also names the app's cookies, its MCP resource URIs (`app://<id>/…`) and what it tells a hub (`software_id`), so sessions sign in again and links to old resources stop resolving.

## Interrupted switches

If the command is killed anywhere from step 6 to step 9 (the computer sleeps or loses power, or someone ends the process), `releases/switch.json` stays behind. The next `change`, `serve --install`, `upgrade`, `status`, `start` or `restart` finds it and settles it before anything else:
- If the new build answers on `/api/health` within the wait, the switch is finished.
- Otherwise it's undone exactly as step 9 does: the previous build, its database, its settings and its service definition come back. If the snapshot wasn't complete yet, nothing had touched the data or settings, so only the previous build is started again. A rollback that had already put things back left no `switch.json`, so nothing is restored twice.

Either way `switch.json` is removed and the result is recorded in `history.jsonl` with `"kind":"recovery"`. `change` reports it as a `recover` step. `status` reports it in `recovered`.

While the change that wrote `switch.json` is still running, nothing touches it: `status` reports `"switching":true`, and `start` and `restart` are refused. A killed change's lock frees itself within 20 seconds, so recovery may wait that long first.

## Exit codes

| Code | Outcome | Meaning |
| --- | --- | --- |
| 0 | `switched` | The new commit is running. |
| 0 | `unchanged` | That commit was already running. |
| 1 | `checks_failed` | Install, typecheck, test, build or rehearsal failed. Nothing changed; the previous build and data are untouched and running. |
| 2 | `rolled_back` | The switch failed. The previous build and its data from before the change are back and running. With `"answering":false`, the previous build hadn't answered by the end of the wait and is probably still starting; don't restore the snapshot. |
| 3 | `rollback_failed` | The switch failed and so did putting the previous build and its data back. The service may be stopped. The message names the snapshot to restore by hand. |
| 64 | `refused` | A usage problem: not a git commit, unknown ref, not installed yet, another change is running, a Node that's gone or doesn't satisfy `engines.node` (step 1), or (`serve --install`) another installed app uses the port. Nothing was done. Also used when an interrupted switch couldn't be undone (the message names the snapshot). |

## `--json`

With `--json`, standard output is one JSON object per line and nothing else.

**Steps**, in order:

```json
{"event":"step","step":"resolve","status":"started"}
{"event":"step","step":"resolve","status":"passed","detail":"3f2a9c1d0b7e"}
```

- `step` is one of `recover` (only after an interrupted switch), `resolve`, `copy`, `install`, `typecheck`, `test`, `build`, `rehearse`, `stop`, `snapshot`, `switch` or `rollback`.
- `status` is `started`, `passed`, `failed` or `skipped`.
- `detail` is optional text.

**The last line** is the result:

```json
{"event":"result","outcome":"switched","release":"3f2a9c1d0b7e","previous":"a81c03e4f5d2","build":"3f2a9c1d0b7e-20261112T190411204Z","previousBuild":"a81c03e4f5d2-20261110T081502113Z","snapshot":"/…/backups/change-2026-11-12T19-04-11.204Z","message":"3f2a9c1d0b7e is running (was a81c03e4f5d2).","log":"/…/releases/change-2026-11-12T19-04-11.204Z.log","address":"http://127.0.0.1:4310","mcp":"http://127.0.0.1:4310/mcp","hostKeyPath":"/Users/…/.local/share/garden-log/host-key"}
```

- `outcome` is one of the outcomes in the table above.
- `release` and `previous` are 12-character commit prefixes. `build` and `previousBuild` name the build folders under `releases/`; they differ from the commits when one commit was built more than once.
- `address` is where the app answers (`APP_URL`, or `http://127.0.0.1:<PORT>`), and `mcp` is its MCP address.
- `hostKeyPath` is the absolute path of the app's host key, `<data directory>/host-key`, which the command makes if it's missing. The host that installed the app reads it to grant itself access without a browser ([the host key](hosts.md#the-host-key)). Every result except a refusal has it.
- `message` is a sentence for a person.
- `log` has the full output of every step, including failing tests.
- `answering` is present, and `false`, only on a `rolled_back` result whose previous build hadn't answered yet (step 9).
- A refusal is `{"event":"result","outcome":"refused","message":"…"}` with exit code 64.

Without `--json`, the same steps print as short lines for a person, followed by the message, and the log's path when something failed.

## `upgrade [--core <kit checkout or core tarball>]`

Moves the app onto a newer kit core through the same safe-change process, so a failed upgrade never switches over. It's how fixes in the core, such as refresh-token rotation, reach apps that vendor it.

**Where the new core comes from,** in order:
1. `--core <path>`: a core tarball (`app-builder-core-<version>.tgz`), or a kit checkout (its root or `packages/core`), which is built and packed first.
2. The `APP_BUILDER_CORE` environment variable.
3. `appBuilder.core` in the app's `package.json`. `create` records the kit checkout it ran from; an installed copy of the kit records nothing.

**The app** must vendor the core (`"@app-builder/core": "file:vendor/…"`) and have no uncommitted changes. Otherwise the command refuses, with exit code 64.

**The steps:**
1. **core.** Pack or take the new core. If it's byte-for-byte the core the app already has, stop with outcome `current`. A version older than the app's is refused. The Node is chosen as `change` chooses it (its step 1), and is refused the same way; this step's `detail` names it. Every later step uses it.
2. **prepare.** In a separate git worktree, on a new branch `app-builder/core-<version>-<commit>`:
   - put the new tarball in `vendor/` and point `package.json` at it, recording `appBuilder.coreVersion`
   - run `pnpm install`, which updates the lockfile
   - copy the new core's build skill into `.agents/skills/build-personal-app`
   - run `pnpm run build`, which regenerates `migrations/`
   - commit "Upgrade the App Builder core to <version>"

   If the install or build fails, stop with `checks_failed` and nothing changed.
3. **The safe-change steps** for that commit: copy, install, typecheck, test, build, rehearse, stop, snapshot, switch, rollback. The new core's own `change` runs them, from the worktree where it's installed, with the same data directory, `--service`, `--health-timeout` and Node. So a new core's switch behaviour, such as a service definition it writes, applies from the upgrade that brings it. When the app isn't installed as a service, only its typecheck and test run, and a pass is outcome `upgraded`.

   An app whose own core doesn't hand the switch over yet (kit `df533b0` and earlier) runs these steps with that older core. After upgrading such an app, run `change` once, so the new core's switch brings the service definition up to date.
4. **merge.** On success, fast-forward the app folder's branch to the upgrade commit, but only if the folder didn't change meanwhile, and run `pnpm install --frozen-lockfile` there (with the service's Node), so the folder's own `pnpm exec app-builder` is the new core's from then on. The step's `detail` says it installed the new core. If that install fails, the step still passes, and the `detail` and `message` say to run `pnpm install --frozen-lockfile` in the folder. If the folder changed, the step is `skipped`, and `branch` names the branch to merge, after which `pnpm install --frozen-lockfile` is needed too.

**Branches.** The upgrade branch is deleted once merged. When the upgrade doesn't switch, the branch stays so someone can look at it.

**Output.** The `--json` lines are the same as `change`'s, with the steps `core`, `prepare` and `merge` added. The result line also carries:
- `from` and `to`: core versions
- `commit`
- `branch`: when it's left unmerged
- `merged`
- the change's `release`, `previous`, `snapshot`, `changeLog`, `changeMessage` and any `answering`

**Outcomes and exit codes:** `current`, `switched` and `upgraded` exit 0. `checks_failed` exits 1, `rolled_back` 2, `rollback_failed` 3, and `refused` 64.

## `status`

The installed app's state. With `--json` it prints one JSON object on one line:

```json
{"app":"garden-log","name":"Garden Log","service":"launchd","installed":true,"state":"running","pid":41237,"since":"2026-11-12T19:04:13.000Z",
 "release":"3f2a9c1d0b7e","build":"3f2a9c1d0b7e-20261112T190411204Z","answering":"3f2a9c1d0b7e","core":"0.2.1","address":"http://127.0.0.1:4310","mcp":"http://127.0.0.1:4310/mcp","port":4310,
 "dataDir":"/Users/…/.local/share/garden-log","logFile":"/Users/…/.local/share/garden-log/server.log","hostKeyPath":"/Users/…/.local/share/garden-log/host-key",
 "lastChange":{"at":"2026-11-12T19:04:11.204Z","outcome":"switched","release":"3f2a9c1d0b7e","previous":"a81c03e4f5d2","message":"…","log":"…"},
 "switching":false,"recovered":null,"lastError":null}
```

**`state`** is one of:

| State | Meaning |
| --- | --- |
| `running` | The process is up and `/api/health` answers. |
| `starting` | The process is up but doesn't answer yet, or keeps failing to start (see `lastError`). |
| `stopped` | No process. |
| `not_installed` | No service definition. |

**The other fields:**
- **`pid` and `since`:** the process and when it started (ISO time), or `null`.
- **`release`:** the commit `current` points at, and **`build`** the build folder.
- **`answering`:** the commit `/api/health` reports. It differs from `release` only in the moment of a switch.
- **`switching`:** `true` while a change is switching right now.
- **`recovered`:** `null`, or `{ "outcome", "message" }` when this call found an interrupted switch and settled it. `outcome` is `finished`, `rolled_back` or `rollback_failed`; the last needs a person, and the message names the snapshot.
- **`core`:** the release's core version.
- **`hostKeyPath`:** the absolute path of the host key (see the result line of `change`), made if it's missing. `null` only when the data directory doesn't exist yet.
- **`lastChange`:** the latest `history.jsonl` entry. Upgrades also have `"kind":"upgrade"`, plus `from` and `to`.
- **`lastError`:** set only when the state isn't `running`. It's the most recent error-looking line in `server.log`, or the service's last exit code, or a note that the app doesn't answer yet.

Exit code 0 whenever the state was read, including `stopped` and `not_installed`. Exit code 64 when the folder isn't an app.

## `start`, `stop`, `restart`

These control the installed service.
- **`restart`** stops it, waits for the old process to exit, starts it, and waits up to 60 seconds (or `--health-timeout`) for `/api/health` to report the current build. On a Mac, launchd keeps the service loaded until its process has exited (up to its 20-second exit timeout), so the stop waits up to 30 seconds for that; a service still loaded when it starts is restarted in place (`launchctl kickstart -k`) instead of bootstrapped again.
- **`start`** and **`restart`** first settle an interrupted switch, and are refused while a change is switching.
- **`start`** does the same without stopping first, and reports `running` when it was already up.
- **`stop`** stops the service and waits up to 15 seconds for the process to exit. On a Mac it stays stopped until it's started again or you log in again.

With `--json` each prints one result line:

```json
{"event":"result","outcome":"restarted","release":"3f2a9c1d0b7e","build":"3f2a9c1d0b7e-20261112T190411204Z","address":"http://127.0.0.1:4310","mcp":"http://127.0.0.1:4310/mcp","message":"Garden Log is running 3f2a9c1d0b7e."}
```

**Outcomes:** `started`, `running`, `stopped` and `restarted` exit 0. `failed` exits 1: the service manager wouldn't start it, or it didn't answer in time. Its `message` says which, in one line: launchd's reason without its advice to rerun as root, and what to do when launchd has the service disabled or macOS has it switched off in Login Items. `refused` exits 64: not installed, no release, a change is switching, or an interrupted switch couldn't be undone.

## `logs`

Shows the end of `server.log`.

| Option | Meaning |
| --- | --- |
| `--lines <n>` | How many lines, from 1 to 10000. Default 200. |
| `--since <time>` | Only lines at or after an ISO time (`2026-11-12T09:00:00Z`) or a span back from now (`15m`, `2h`, `1d`). |
| `--follow` | Keep printing new lines until stopped (SIGINT or SIGTERM). |
| `--change` | Show the latest install, change or upgrade log instead of `server.log`. |
| `--json` | One JSON object per line: `{"time":"2026-11-12T19:04:13.512Z","text":"Garden Log is ready at http://127.0.0.1:4310"}`. |

**Times.** A line without its own time, such as a stack trace or a Node warning, takes the time of the line before it, or `null` at the start of the file. `--since` leaves out lines whose time is `null`.

**Bounds.** At most the last 5 MB of the file is read, and the last `--lines` lines after `--since` are printed.

Exit code 0. Exit code 64 for a bad option, or for `--change` before any install has run.

## Health

Every Node server answers `GET /api/health` with `{ "ok": true, "app": "<id>", "release": "<commit>", "build": "<build folder name>" }`. That's how the command knows which build is answering. Older cores answer only `release`, holding the folder name; the commands accept that too. The check goes to `127.0.0.1` at the configured `PORT`, with `APP_URL`'s host as the `Host` header.

## For Ri

- **New app:** `create`, commit, then `serve --install --json` in the app's folder.
- **Change app:** the agent commits on a branch in its own working copy. Ri runs `change <commit> --json` in the app's folder; the command reads that commit from git.
- **Show progress** from the step lines, and the result's `message`.
- **On exit code 1,** show the failing step and offer the log to the agent to fix.
- **Apps page:** `status --json` for the state, `restart --json` for Restart, and `logs --json --lines 500` (or `--since 1h`, or `--follow`) for Logs.
- **Taking a kit update:** `upgrade --core <the kit tarball Ri carries> --json`. It runs through the same checks and rollback as a change.
- **Never start the app's server yourself** or open its data directory. One server writes an installation's data.

## Carrying the kit

The kit's command-line tool is the core package, `@app-builder/core`.

**Install it** from its tarball (`pnpm pack` in `packages/core`) into a folder of its own:

```bash
npm install --omit=dev app-builder-core-<version>.tgz
```

Then run `node node_modules/@app-builder/core/bin/app-builder.mjs <command>` in the app's folder.

**What it needs at run time:**
- **Its installed dependencies,** about 230 MB. Install them with the same Node version that will run them, because better-sqlite3 and esbuild include native code.
- **`pnpm` on `PATH`.** `create` packs the core and writes the lockfile. `serve --install`, `change` and `upgrade` install dependencies and run the app's scripts in the copy they check.
- **`git`.** `change`, `upgrade` and `serve --install` read commits; `create` runs `git init` when git is there.
- **`tar`, `ps`, and `launchctl` (or `systemctl`),** which come with macOS and Linux.

Verified on 2026-11-12: `create` and `status` ran from such an installed copy with no kit checkout. Since an installed copy records no kit path in new apps, upgrades need `--core <tarball>`.
