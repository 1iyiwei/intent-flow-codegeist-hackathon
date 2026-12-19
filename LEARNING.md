# Learning notes

These notes explain the Atlassian platform capabilities that Intent Flow uses. Each section says what the capability is, how this app uses it, what surprised us while building, and where to read more. A section is added when the task that introduces the capability is done.

Status labels follow Atlassian's own: a capability marked **Preview** can change faster than a generally available one.

## Forge functions and the manifest

**What it is.** A Forge app is a folder with a manifest (`manifest.yml`) and code. The manifest is the contract with the platform. It declares:

- **modules**: the places the app plugs into Atlassian products, such as an issue panel, an event trigger or a Rovo agent;
- **functions**: named handlers that Atlassian runs when a module needs code;
- **resources**: the UI bundles that modules display;
- **permissions**: the scopes the app needs, and any external network access;
- **app**: the app ID and the runtime.

Functions are serverless. Atlassian runs your handler on demand in its own [Node.js runtime](https://developer.atlassian.com/platform/forge/function-reference/nodejs-runtime/). There is no server for you to run, and the manifest decides when code is invoked.

**How Intent Flow uses it.** Our `manifest.yml` currently contains:

| Manifest entry | What it is for |
|---|---|
| `jira:issuePanel` | The [issue panel](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/) that will show the inferred intent. `render: native` means UI Kit. |
| `jira:issueContext` | An [issue context](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-context/) group: a collapsible section on the right side of the issue, under the fields. It shows the same UI as the panel, and it is visible without clicking anything, which the issue panel is not. |
| `jira:globalPage` | A temporary [global page](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-global-page/) for debugging, because issue panels are hard to find. |
| `trigger` | A [trigger](https://developer.atlassian.com/platform/forge/manifest-reference/modules/trigger/) that runs a function on Jira and Confluence events. |
| `rovo:agent` and `action` | A [Rovo agent](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/) and an [action](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/) it can call. |
| `function` | Maps a function key to a handler. `index.handler` means the `handler` export of `src/index.ts`. |
| `resources` | Points the panel at `src/frontend/index.tsx`. |
| `permissions.scopes` | `read:jira-work`, `write:jira-work` and `storage:app`. Each trigger event and each API call needs a matching scope, and `forge lint` tells you which. |
| `app.runtime` | `nodejs26.x` on `arm64` with 256 MB. |

There is no `permissions.external` block and no `llm` or `remote` module. That is deliberate: the app makes no outside calls, so it costs nothing to run and is eligible for Atlassian's [Runs on Atlassian](https://go.atlassian.com/runs-on-atlassian) program.

**Deploying and installing.** These are separate steps.

1. `forge deploy` packages the code and uploads it to an environment (development, staging or production). Forge [compiles TypeScript and bundles dependencies with Webpack](https://developer.atlassian.com/platform/forge/manifest-reference/packaging/), so we write TypeScript directly. The bundler reads `tsconfig.json`, so it must not set `noEmit`.
2. `forge install` puts a deployed version on a site, once for each product. We installed on Jira and on Confluence. The Confluence install is there so that a Jira-side function can call the Confluence API later (see the triggers section for why we do not use a Confluence trigger).

Versions have a major and a minor part. Adding scopes made a **major** version (2.0.0 to 3.0.0). The deploy refused until we passed `--approve MAJOR_VERSION_RULE`, and existing installs would need an admin to approve the upgrade (`forge install --upgrade`). Adding the debug page changed nothing about scopes, so it was a **minor** version (3.1.0) and appeared on the existing install without a reinstall. Read about [major version upgrades](https://go.atlassian.com/forge-major-app-version-upgrades).

**What surprised us.**

- Every Forge app needs a [Developer Space](https://developer.atlassian.com/platform/forge/developer-space/developer-spaces-introduction), created in the Developer Console or with `forge developer-spaces create`.
- A free developer site has no Rovo, so we use a [Forge demo site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/) from `forge site provision`. It includes Rovo and lasts 90 days.
- Forge issue panels are hidden by default. Users have to find them from the **Apps** button or the **•••** menu.
- The trigger started firing the moment the app was installed, before we wrote any capture code. The logs (`forge logs`) showed one line per Jira action.
- The template that `forge create` produced is JavaScript, and it includes an `AGENTS.md` aimed at AI agents. We converted the code to TypeScript and left `AGENTS.md` out of the repo.

**Read more.** [Getting started with Forge](https://developer.atlassian.com/platform/forge/getting-started/) and the [Jira events reference](https://developer.atlassian.com/platform/forge/events-reference/jira/).

## Forge storage

**What it is.** The [Key-Value Store](https://developer.atlassian.com/platform/forge/runtime-reference/storage-api-basic/) (`@forge/kvs`) keeps JSON values under string keys: `kvs.set`, `kvs.get`, `kvs.delete`, and `kvs.query()` to list keys by prefix. It needs the `storage:app` scope.

**How Intent Flow uses it.** One key per kind of record, with the user and the epic in the key:

| Key | Holds |
|---|---|
| `consent:{user}` | whether the user opted in |
| `events:{user}` | the user's recent activity events, newest 200, as one list |
| `hypothesis:{user}:{epic}` | the latest rule-based result |
| `assessment:{user}:{epic}` | the latest Rovo agent assessment |
| `applied:{hypothesis}:{action}` | that an action was already applied, so it is never applied twice |

The code never builds a key by hand. `src/storage/keys.ts` checks every part of a key, so a user id cannot contain a character that escapes its prefix, and opt-out can safely delete everything under `hypothesis:{user}:`.

**Things worth knowing.**

- **Storage is separate for each installation.** Our app is installed in Jira and in Confluence, and Atlassian says data stored from one is not visible from the other. This is the reason the app does not capture Confluence events (see the triggers section).
- **`get` is strictly consistent, `query` is not.** A key written a moment ago can be missing from a prefix listing. We list keys only to clean up on opt-out.
- **Limits.** A key can be up to 500 characters, and a community answer puts the value limit at about 240 KB. Billing counts requests in 10 KB steps, and writes cost much more than reads. Reads and writes are free up to a monthly allowance and billable above it, which is why we keep values small (280-character excerpts, 200 events).
- **Our one real weakness.** Capturing an event reads the whole list, changes it and writes it back. Two triggers that fire at the same moment can overwrite each other and lose an event. Storing one key per event would fix it. We accepted the risk for a demo, and `captureCore.ts` says so.
- **Testing without Forge.** Every module depends on a small `KeyValueStore` interface. Tests use `MemoryStore`, which keeps values as JSON strings, so a `Date` becomes a string and an `undefined` field disappears, as in the real store.

## Forge product triggers

**What it is.** A [trigger](https://developer.atlassian.com/platform/forge/manifest-reference/modules/trigger/) runs one of your functions when something happens in Jira or Confluence, with no user action. You list the events in the manifest, and the platform calls your handler with a payload.

**How Intent Flow uses it.** Two Jira events, `avi:jira:updated:issue` and `avi:jira:commented:issue`, feed `src/capture.ts`. The handler decides what to record in this order: ignore other event types and events caused by the app itself (`selfGenerated`), find the user, check consent, work out which epic the issue belongs to, then store the event. Consent comes before any lookup or write.

**What we learned about the events.** The [Jira events reference](https://developer.atlassian.com/platform/forge/events-reference/jira/) has the details.

- **There is no "transitioned" event.** A status change arrives as `avi:jira:updated:issue` with a changelog item for the `status` field. We store such an update as a transition.
- **Assignment fires twice.** Assigning an issue sends both an assigned event and an updated event, so a handler for both would double count. We subscribe to updated only.
- **A comment event also fires when a comment is edited.**
- **Comments are not plain text.** The body is Atlassian Document Format, a tree of nodes, so we collect its text nodes.
- **Confluence events do not reach Jira.** We checked on the demo site: a Confluence page update was delivered only to the Confluence installation, and the Jira comment only to the Jira installation. Triggers and storage are both separate for each product, so a Confluence trigger could not write to the store the Jira panel reads, or check the consent record. Page edits are read from Confluence's version history when an inference runs instead.
- **Payload shapes are not fully documented.** The handler logs the shape of each payload (field names and types, never values) so we can check the real structure on a live site, and the epic lookup falls back to a Jira API call when the payload does not name the epic.

**What the handler deliberately does not copy.** For an update it stores only the names of the changed fields, never their values, because descriptions and summaries can hold anything. For a comment it stores up to 280 characters of text, which the consent prompt states.
