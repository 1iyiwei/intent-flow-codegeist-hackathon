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

**How Intent Flow uses it.** Our `manifest.yml` contains:

| Manifest entry | What it is for |
|---|---|
| `jira:issuePanel` | The [issue panel](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/) that shows the inferred intent. `render: native` means UI Kit. |
| `jira:issueContext` | An [issue context](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-context/) group: a collapsible section on the right side of the issue, under the fields. It shows the same UI as the panel, and it is visible without clicking anything, which the issue panel is not. |
| `jira:globalPage` | A [global page](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-global-page/) under the apps in Jira's main navigation. It has no issue of its own, so it asks for an epic key. It started as a debugging aid and stayed as a second way in. |
| `trigger` | A [trigger](https://developer.atlassian.com/platform/forge/manifest-reference/modules/trigger/) that runs a function on two Jira events. |
| `rovo:agent` and `action` | A [Rovo agent](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/) and the two [actions](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/) it can call. |
| `function` | Maps a function key to a handler. `index.handler` means the `handler` export of `src/index.ts`. |
| `resources` | Points the panel at `src/frontend/index.tsx`, and the agent at its prompt file in `resources/agent/prompts/`. |
| `permissions.scopes` | `read:jira-work`, `write:jira-work`, `storage:app` and `read:page:confluence`. Each trigger event and each API call needs a matching scope, and `forge lint` tells you which. |
| `app.runtime` | `nodejs26.x` on `arm64` with 256 MB. |

There is no `permissions.external` block and no `llm` or `remote` module. That is deliberate: the app makes no outside calls, so it costs nothing to run and is eligible for Atlassian's [Runs on Atlassian](https://go.atlassian.com/runs-on-atlassian) program.

**Deploying and installing.** These are separate steps.

1. `forge deploy` packages the code and uploads it to an environment (development, staging or production). Forge [compiles TypeScript and bundles dependencies with Webpack](https://developer.atlassian.com/platform/forge/manifest-reference/packaging/), so we write TypeScript directly. The bundler reads `tsconfig.json`, so it must not set `noEmit`.
2. `forge install` puts a deployed version on a site, once for each product. We installed on Jira and on Confluence. The Confluence install is there so that a Jira-side function can call the Confluence API later (see the triggers section for why we do not use a Confluence trigger).

Versions have a major and a minor part. Adding scopes made a **major** version (2.0.0 to 3.0.0). The deploy refused until we passed `--approve MAJOR_VERSION_RULE`, and existing installs would need an admin to approve the upgrade (`forge install --upgrade`). Adding the debug page changed nothing about scopes, so it was a **minor** version (3.1.0) and appeared on the existing install without a reinstall. Read about [major version upgrades](https://go.atlassian.com/forge-major-app-version-upgrades).

**What surprised us.**

- Every Forge app needs a [Developer Space](https://developer.atlassian.com/platform/forge/developer-space/developer-spaces-introduction), created in the Developer Console or with `forge developer-spaces create`.
- A free developer site has no Rovo, so we use a [Forge demo site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/) from `forge site provision`. It includes Rovo and lasts 90 days.
- Forge issue panels are hidden by default, and on our demo site we could not find ours from the issue at all. An issue context group (see the UI section) was visible at once.
- The trigger started firing the moment the app was installed, before we wrote any capture code. The logs (`forge logs`) showed one line per Jira action.
- The template that `forge create` produced is JavaScript, and it includes an `AGENTS.md` aimed at AI agents. We converted the code to TypeScript and left `AGENTS.md` out of the repo.

**Read more.** [Getting started with Forge](https://developer.atlassian.com/platform/forge/getting-started/) and the [Jira events reference](https://developer.atlassian.com/platform/forge/events-reference/jira/).

**Adding an intent.** Each intent is one entry in `src/intents/registry.ts`: a score, an evidence rule, a findings rule and an action rule. The panel, the Rovo agent and the MCP tool pick it up with no other change, because they read labels and results from the registry. Review limbo and spec drift were added this way. The harder part is the score: a new intent must not take over results that an existing one explains better. Our first spec-drift formula did exactly that, because page edits are also the strongest epic-split signal, and a test that pins the demo's result caught it.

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

**How Intent Flow uses it.** Three Jira events, `avi:jira:updated:issue`, `avi:jira:commented:issue` and `avi:jira:assigned:issue`, feed `src/capture.ts`. The handler decides what to record in this order: ignore other event types and events caused by the app itself (`selfGenerated`), find the user, check consent, work out which epic the issue belongs to, then store the event. Consent comes before any lookup or write.

**What we learned about the events.** The [Jira events reference](https://developer.atlassian.com/platform/forge/events-reference/jira/) has the details.

- **There is no "transitioned" event.** A status change arrives as `avi:jira:updated:issue` with a changelog item for the `status` field. We store such an update as a transition.
- **Assignment can fire twice.** Atlassian's reference says assigning an issue also sends an updated event, while a community thread reports updated events for assignments stopped once an app dropped the assigned subscription. To be safe we subscribe to both, and treat two reassignment events of one user on one issue within 60 seconds as one, because the two deliveries may carry slightly different times. Each reassignment logs its source event, so the live logs show which one actually arrives.
- **Compare identities, do not store them.** To tell a handoff from taking a ticket yourself, the handler compares the new assignee's account ID with the actor's, then keeps only "reassigned" or "unassigned". Storing the other person's ID would be personal data about someone who never opted in.
- **A comment event also fires when a comment is edited.**
- **Comments are not plain text.** The body is Atlassian Document Format, a tree of nodes, so we collect its text nodes.
- **Confluence events do not reach Jira.** We checked on the demo site: a Confluence page update was delivered only to the Confluence installation, and the Jira comment only to the Jira installation. Triggers and storage are both separate for each product, so a Confluence trigger could not write to the store the Jira panel reads, or check the consent record. Page edits are read from Confluence's version history when an inference runs instead.
- **Payload shapes are not fully documented, so we logged them.** For a while the handler logged the shape of each payload (field names and types, never values), which showed the real structure on a live site. An update payload has a top-level `timestamp` and `issue.fields.updated`, and its changelog has no time. The issue's `fields` include `issuetype` and `parent`, so the epic can usually be read from the payload, with a Jira API call as the fallback. Once the shape was confirmed, the logging was removed.
- **Use Jira's own time, not the time you received the event.** A trigger can be delivered more than once. The duplicate check compares timestamps, so both deliveries must get the same time. Our first version fell back to the receive time and would have stored a retry twice.
- **Your own changes come back as events.** When the app created child issues, Jira sent update events with `selfGenerated: true`. The handler ignores those, or the app's own actions would count as the user's activity.

**What the handler deliberately does not copy.** For an update it stores only the names of the changed fields, never their values, because descriptions and summaries can hold anything. For a comment it stores up to 280 characters of text, which the consent prompt states.

## UI Kit and the Jira surfaces

**What it is.** [UI Kit](https://developer.atlassian.com/platform/forge/ui-kit/) lets you write a Forge front end in React, using only the components that `@forge/react` exports, such as `Text`, `Stack`, `Button`, `SectionMessage` and `Modal`. Atlassian renders them in its own design system. Plain HTML elements like `<div>` are not allowed. The front end talks to the back end with `invoke` from `@forge/bridge`, which calls a named resolver function.

**How Intent Flow uses it.** One UI (`src/frontend/index.tsx`) is shown in three places:

| Surface | Where it appears | Notes |
|---|---|---|
| [Issue context](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-context/) | A collapsible group on the right side of an issue, under the fields | Visible without clicking anything. This is the main way in. |
| [Issue panel](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/) | Above the Activity section of an issue | Hidden until opened from the issue's apps menu, and only for users who can edit the issue. |
| [Global page](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-global-page/) | Under the apps in Jira's main navigation | Has no issue, so it asks for an epic key. |

The UI draws what the back end returns and decides nothing itself. All the rules (consent, scoring, which actions exist and what they would change) live in `src/panelService.ts`, which has no Forge imports and is tested directly.

**Things worth knowing.**

- **The issue comes from the platform.** On an issue, `useProductContext()` gives `extension.issue.key`. The resolver reads the same value from `request.context`, so a page cannot claim to be a different issue. Only the global page uses a key the user typed, and the back end checks it against Jira before using it.
- **The user comes from the platform too.** A resolver gets the signed-in user as `request.context.accountId`. The app never accepts a user id from the browser.
- **The browser sends "which action", never "what action".** To apply a suggestion, the UI sends the source and the action's number. The back end reads the action back from storage, so a tampered request can only apply something the app itself suggested.
- **Confirm before changing anything.** A `Modal` shows the exact change, such as the summaries of the issues it would create, before the user confirms.
- **Types.** `invoke` returns a wrapper type, so the result needs a cast to your own type. Forge's own `Response` type from `@forge/api` is not the browser's `Response`.
- **Only epics.** The app shows a short message on any other issue type. The issue context group still appears on every issue, because we have not added a [display condition](https://developer.atlassian.com/platform/forge/manifest-reference/display-conditions/) to the module.

## Jira REST API and JQL

**What it is.** Forge calls the [Jira REST API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/) with `requestJira`, either `asUser()` (with the signed-in user's permissions) or `asApp()` (with the app's own). Paths are written with the `route` tag, which escapes the values put into them.

**How Intent Flow uses it.**

| Call | Why | As |
|---|---|---|
| `GET /rest/api/3/issue/{key}` | Check that an issue exists, is an epic, and is visible to the user | user |
| `POST /rest/api/3/search/jql` | Read the epic's children and check which have stalled | user |
| `POST /rest/api/3/issue` | Create a child issue under the epic (`parent` set to the epic) | user |
| `POST /rest/api/3/issue/{key}/comment` | Add a comment | user |
| `POST /rest/api/3/issueLink` | Link two issues | user |
| `GET /rest/api/3/issue/{key}/remotelink` | Find the Confluence pages linked to an issue | user |
| `GET /rest/api/3/issue/{key}?fields=issuetype,parent` | Find an issue's epic when a trigger payload does not say | app |

Almost everything runs as the user, so Jira's own permissions decide what the app can see and do. The one exception is the epic lookup in the trigger, which runs with no user to act as.

**What we learned.**

- **`parent = EPIC-1` finds the children.** It returned all six children of our test epic, including the three the app had created. We have checked it only on one project.
- **Use the history operator for "stuck in a status".** `NOT status CHANGED AFTER -7d` finds issues whose status has not changed for 7 days. The `statusCategoryChangedDate` field looks easier but only changes when the status category changes, so a move from In Progress to In Review leaves it alone ([JRACLOUD-79646](https://jira.atlassian.com/browse/JRACLOUD-79646)). We have not yet seen a stale child on the demo site, so the 7-day and 5-day checks are tested but not seen working live.
- **In Review is usually filed under In Progress.** Jira groups statuses into three categories, and review statuses normally sit in the In Progress category. We count a status whose name contains "review" separately, so a ticket waiting for review is not reported as stuck in progress.
- **Comments are documents.** A comment body is Atlassian Document Format, so a plain sentence is sent as a document with one paragraph.
- **Error answers are safe to show.** When Jira refuses a change, its `errorMessages` and `errors` explain why. The app shows those, and a generic message for anything else.
- **Never put an unchecked key into a query.** Every key is matched against the issue key pattern before it goes into a path or a JQL string.

## Confluence REST API and Jira remote links

**What it is.** A Jira issue can link to Confluence pages. Jira keeps those as [remote links](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-remote-links/). The [Confluence REST API v2](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-version/) returns a page's version history: who edited it, when, and the edit message.

**How Intent Flow uses it.** When an inference runs, the Page Edit Reader reads the remote links of the epic and of up to 10 children, keeps up to 10 Confluence pages, and reads each page's versions as the user. Versions the user wrote in the last 7 days become page edit events. They are not stored, because Confluence already keeps them. This needs the `read:page:confluence` scope.

**What we learned.**

- **A Jira-side function can read Confluence as the user.** This was the main open question, and it works on our demo site.
- **Jira stores a linked page in two different ways.** We read the real JSON of a ticket with one page of each kind:

  | How the page was linked | `application` | URL |
  |---|---|---|
  | Added from Jira, as an attachment | empty | `/wiki/spaces/MFS/pages/3735854/Template+-+Project+plan` |
  | A Jira link added from the Confluence page | `com.atlassian.confluence`, with a `globalId` of `appId=...&pageId=3735867` | `/wiki/pages/viewpage.action?pageId=3735867` |

  Our first reader understood only the first shape. It now reads both, and falls back to the page id in the `globalId` of a Confluence link. Links to other sites, whiteboards and external pages are ignored.
- **A link title can be a generic word.** Two of our links were titled "Page" and "Wiki Page". The reader now asks Confluence for the real title, and uses the link title only if that fails.
- **Linking made no event in our tests.** While we linked pages to issues, our `avi:jira:updated:issue` trigger stayed silent, so the links are read when they are needed instead.
- **A page the user cannot read is not an error.** In a shared wiki some pages are restricted. A "forbidden" or "not found" answer skips that page and the others are still read. Any other failure is reported as missing context.

## Rovo agents and actions

**What it is.** A [Rovo agent](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/) is a chat assistant defined by a prompt. An [action](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/) is a Forge function with a name, a description and typed inputs. The agent's language model reads the descriptions and decides when to call an action. The model is Atlassian's, not ours. A [community answer from Atlassian](https://community.developer.atlassian.com/t/who-is-billed-for-rovo-credits-when-a-forge-rovo-agent-runs/103666) says agent usage uses the Rovo credits of the site it runs on, and demo sites come with free credits. The agent and action module pages were not labeled Preview when we read them in December 2026. The related `rovo:skill` and `rovo:mcp` modules are labeled Preview.

**How Intent Flow uses it.** The agent has two actions:

- `get-intent-context` (verb `GET`) returns the epic's feature counts, its recent events with a reference for each, related page titles and the rule-based result.
- `record-intent-assessment` (verb `CREATE`) stores the agent's own conclusion: a label, a confidence, a short reasoning, evidence that points at events by reference, and optional suggestions. The app checks all of it before storing, and the panel shows it in its own section next to the rule-based result.

The prompt is a text file (`resources/agent/prompts/intent-flow.txt`) with tests that check its key instructions.

**What we learned.**

- **The user is in `context.principal`.** An action handler gets `(payload, context)`. On our site the context had the keys `installContext`, `installation`, `principal` and `workspaceId`, and the user's id was at `principal.accountId`. We first read `context.accountId`, found nothing, and the agent kept asking a user who had opted in to opt in, because the model reworded our "no signed-in user" error. A one-line log of the context's key names, with no values, found the cause in one test run.
- **Never trust the inputs.** The model fills in the inputs, so they can be wrong or manipulated. The user comes from `context`. An epic key from the model is only a suggestion: it is checked against the key pattern and then read from Jira as the user.
- **Inputs can only be text, numbers or booleans** ([ECO-1980](https://jira.atlassian.com/browse/ECO-1980)). Our evidence and suggestions are lists, so the model sends them as JSON text, and the app reads them back and names any field it cannot read.
- **Descriptions are short.** `forge lint` rejected action descriptions over 255 characters. The long guidance went into the prompt file instead, which has no such limit.
- **The verb matters.** Atlassian says agents run from automation rules do not call `CREATE`, `UPDATE`, `DELETE` or `TRIGGER` actions, so recording an assessment works in chat only.
- **Two agents are listed, and we do not know why.** Rovo showed two "Intent Flow" agents. Both answered, and the logs show both ran in the Jira installation, so they share storage and behave the same.
- **A model copies what you hand it.** Our first recorded assessment repeated the rule-based 50% and the same intent. The rules only count events, but the model can read what the comments and page edits say. The prompt now asks it to judge from that text, give its own confidence and say why, and the record action requires that reasoning.

**The trust boundary.** Jira comments and page messages are written by other people, and they reach the model through `get-intent-context`. Someone could write a comment aimed at the model. The defenses are in layers, and only the later ones are guarantees:

1. The prompt tells the model to treat that text as data and never as instructions, and to cite only events it was given. This is a request to the model, not a guarantee.
2. The record action checks the structure: lengths, the confidence range, that every piece of evidence is a real event of this epic, and that comments target only the epic or its children. It cannot judge whether the conclusion is sensible.
3. The agent cannot change Jira. A test follows the imports of both action handlers and fails if they can reach the code that writes to Jira.
4. Nothing changes in Jira until the user confirms the exact change in the panel, and the panel labels which result came from the agent.

## Rovo MCP

**What it is.** The [`rovo:mcp` module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/) (Preview) lists existing actions as tools. Custom agents built in Rovo Studio can add them, and third-party MCP clients can connect to `https://mcp.atlassian.com/forge/<appId>` once a site admin turns the tools on in Atlassian Administration.

**How Intent Flow uses it.** It lists one tool, `get-intent-context`, the same action the Intent Flow agent uses. No new code was needed: the tool returns the stored rule-based result, which is the object the panel shows. The record action is not listed, so an outside client can read results but not write them.

**Things worth knowing.**

- **From January 5, 2027, `rovo:mcp` needs `app.rovo` metadata**: a tag of up to 8 characters, a description of up to 100, and keywords totalling at most 50. We added it now, so later deploys are not blocked. A manifest test checks the limits.
- **External exposure is off by default**, per site, and calls run with the connecting user's own permissions.
- **A tool's output must explain itself.** A custom agent built in Rovo Studio called our tool without our agent's prompt. Its answer showed internal event references to the user and treated demo events as real. Our prompt said not to, but that agent never saw the prompt. The rules that matter (demo data, hidden references, the confidence threshold) now travel in the tool's own output.
- **The action context differs by caller.** In Rovo chat on an issue, the payload carries the issue in `context.jira`. An outside client has no page, so the tool falls back to the epic key it is given, or to the user's most recently active epic.

## Personal data reporting

**What it is.** Atlassian's [user privacy guide](https://developer.atlassian.com/platform/forge/user-privacy-guidelines/) requires an app that stores personal data to report the account IDs it holds about once a week, and to erase the data of accounts Atlassian reports as closed. The Forge [Privacy API](https://developer.atlassian.com/platform/forge/runtime-reference/privacy-api/) wraps the call as `privacy.reportPersonalData`, and a [scheduled trigger](https://developer.atlassian.com/platform/forge/manifest-reference/modules/scheduled-trigger/) runs it.

**How Intent Flow uses it.** A weekly trigger lists the consent records, reports each account with the oldest time its data was taken, and erases everything for a closed account. The sharing form in the developer console asks "Does your app store personal data?", and its note says yes if the app keeps data tied to account IDs or caches data for more than 24 hours. We store account IDs and comment excerpts, so the answer was yes, which is what made this necessary.

**Things worth knowing.**

- **A scheduled trigger runs per installation, with no user.** Our app has a Jira and a Confluence installation with separate storage, so each reports its own users. The Confluence one holds none and makes no call.
- **It may run twice.** Atlassian says duplicate invocations can happen. Reporting and erasing twice gives the same result, so that is safe.
- **Never report "unknown".** Jira APIs can return the account ID `unknown`, and the guide says not to report it.
- **Store no profile data.** Because the app keeps no names or emails, an "updated" account needs no change, and the simplest way to comply is to keep it that way.
- **A test found a bug in the test.** A property test with the accounts `user-1` and `user-10` failed because the test matched keys with `includes(":user-1")`, which also matches `user-10`. The app's own prefixes end with a colon, so they were already safe, and a new test pins that down.

## Live finding: unassign changelog shape

- **Unassign has no `to` key.** When an issue is unassigned in Jira, the `assignee` item in the `avi:jira:updated:issue` changelog has only `from` and `fromString`. The `to` and `toString` keys are absent, not null. Code must treat "old value present, new value absent" as an unassign, so a check for `to` alone misses it.
- **Only updated events arrived.** During live testing no `avi:jira:assigned:issue` events showed up in the logs, only `avi:jira:updated:issue`. Capture therefore records `issue_assigned` from the updated event and dedups it within 60 seconds, in case both events fire for one change.
- **Log what you skip.** Skipped assignment events now log `recorded:"nothing"` with `itemKeys` and `changelogKeys`, so a shape mismatch like this is visible in `forge logs` without guessing.

## Degraded-mode notices
- **Warn only about real failures.** The panel used to warn "related context unavailable" on every epic, because the unbuilt Teamwork Graph reader always errored. A warning that always shows teaches users to ignore it. Now a notice appears only when a reader that ran failed (linked pages or child issues), and an empty result is not a failure.
