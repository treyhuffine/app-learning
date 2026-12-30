# Hosts and assistants

A **host** is whatever connects to an app: Claude, ChatGPT, Ri, a browser extension or a script. This page is for people building one, or working on how the core talks to one. To connect an assistant to your own app, see "Connect an assistant" in the README.

Everything here is standard MCP and OAuth unless it says otherwise.

## Connecting

The MCP address is `<app address>/mcp`, over Streamable HTTP. It always needs a token, on the person's own computer too. A request without one gets `401` with a `WWW-Authenticate` header, and a standard client takes it from there: discovery, dynamic registration, PKCE (S256 only) and the consent screen.

- **Every connection asks.** The consent screen always appears. The person chooses what the connection may see and whether it may read, also make changes, or, in an app that offers it, only add.
- **One registration is one connection.** The choice belongs to the client's registration, so it survives a token refresh. Two workspaces that need different access should register separately.
- **Tokens work only at `/mcp`.** The website, its API and its files refuse them, so a connection's limits can't be stepped around.
- **No accounts on a personal computer.** Until someone signs up, the browser on that computer is the owner, and the consent screen needs no sign-in.
- **Loopback names.** A local app answers on `127.0.0.1`, `localhost` and `[::1]`, and its discovery documents use whichever one the client used.

### Tokens

Access tokens last an hour. Refresh tokens last 30 days and are replaced each time they're used.

- For 30 seconds after a refresh, the old refresh token returns the same new pair, so a lost answer doesn't break the connection.
- After that, using an old refresh token revokes the client's tokens for that person.
- To disconnect, send a refresh token to the `revocation_endpoint` named in the server metadata. Revoking an access token ends only that token.

### Clients in a browser

Browser extensions and web pages can connect. Discovery, registration, the token and revocation endpoints, and `/mcp` answer any origin, without cookies. A client in a browser must register with `token_endpoint_auth_method: "none"` and have no secret. Every other route answers only the app's own origin.

A client that only saves things, such as a "save this link" extension, can ask for the `add_only` scope. The consent screen then starts on "Only add". The person still decides.

## Tools and views

| Tool | What it returns |
| --- | --- |
| An action, such as `list_books` | `{ result }`, as data. It draws nothing |
| `show_*` | `{ view, data }`, drawn as a card |
| `open_<app>` | The whole app, full screen. It takes an optional `path`, such as `/books/<id>` |
| `search_mentions` | `{ items }`, for the host's @ menu |
| `read_settings`, `change_settings` | The app's settings, for its own view |

Every tool has an output schema.

- **View-only tools** carry `_meta.ui.visibility: ["app"]`. The host should keep them from the model. The app can't tell the model and the view apart, because they share one connection, so this is the host's job.
- **The view reaches nothing on the network.** It opens links, saves files and drafts messages by asking the host, and first checks that the host supports it.
- **The way out** is `_meta["app/url"]` on a drawn result: the app's address, for "Open in browser".
- **What the person is looking at** goes to the model's context as `{ app, revision, selected: { id, title } | null, … }`. It carries IDs and titles, never whole records, and stays within 16 KiB.

## The host key

Some hosts install apps on the same computer. For those, opening a consent screen in a browser adds nothing, and it fails when the person is using the host from another device. So such a host can ask the same question in its own window and grant the answer directly.

It proves it's on the same computer with the **host key**: a random secret in `<data directory>/host-key` that only the computer's user can read. `status --json` gives its path as `hostKeyPath`.

| Request | What it does |
| --- | --- |
| `GET /api/host/access-choices` | The consent screen's choices: `{ choices: [{ access, label, description }], recommended }` |
| `POST /api/host/approve` | Takes `{ authorizationUrl, access }`, where the address is the one the host's OAuth client made. Answers `{ redirectTo }` with the code and state |

Send the key as `Authorization: Bearer <key>`. The host then exchanges the code with PKCE as usual, and the connection appears in Settings like any other.

**Why this is safe.** Anything that can read the key can already read the app's database, so the key gives it nothing new. The app doesn't defend against programs running as the same user. These requests are refused:

| Refused | Answer |
| --- | --- |
| An app with no data folder, such as one on Cloudflare | 404 |
| A request from a web page (it has an `Origin` header) | 403 |
| A request through a proxy or tunnel (it has a forwarding header) | 403 |
| A missing or wrong key | 401 |
| An app where someone has signed up | 409 `sign_in_required` |

On 404 or 409, open the consent screen in a browser instead.

## Hubs

A hub is an MCP server that holds the person's connected accounts and lends apps what they approve. An app that wants mail or calendar events declares what it needs and why, and the person connects it once in the app's Settings.

[Ri](https://ri.app) is the only hub today. Another one needs an adapter in `packages/core/src/connectors.ts`, because tools with the same name can still mean different things.

A host that is also a hub, on the same computer, can connect the app to itself with the host key:

| Request | What it does |
| --- | --- |
| `GET /api/host/hub` | Whether the app is connected, and what it asks for |
| `POST /api/host/hub` with `{ url }` | Suggests the hub's address. An app that already has one keeps it |
| `POST /api/host/hub/connect` with `{ url }` | Starts connecting. Answers `{ authorizationUrl }` for the hub to approve, or `{ connected: true }` |
| `POST /api/host/hub/finish` with `{ code, state }` | Finishes it. The app checks the state and exchanges the code itself |

The address must be plain `http` on the same computer. The same requests are refused as above.

## Installing and changing apps

A host that installs apps runs the same commands a person would. [Changing a running app safely](safe-change.md) lists each command, its `--json` output and its exit codes.
