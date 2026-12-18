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
| `jira:globalPage` | A temporary [global page](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-global-page/) for debugging, because issue panels are hard to find. |
| `trigger` | A [trigger](https://developer.atlassian.com/platform/forge/manifest-reference/modules/trigger/) that runs a function on Jira and Confluence events. |
| `rovo:agent` and `action` | A [Rovo agent](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/) and an [action](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/) it can call. |
| `function` | Maps a function key to a handler. `index.handler` means the `handler` export of `src/index.ts`. |
| `resources` | Points the panel at `src/frontend/index.tsx`. |
| `permissions.scopes` | `read:jira-work`, `write:jira-work` and `read:confluence-content.summary`. Each trigger event needs a matching scope, and `forge lint` tells you which. |
| `app.runtime` | `nodejs26.x` on `arm64` with 256 MB. |

There is no `permissions.external` block and no `llm` or `remote` module. That is deliberate: the app makes no outside calls, so it costs nothing to run and is eligible for Atlassian's [Runs on Atlassian](https://go.atlassian.com/runs-on-atlassian) program.

**Deploying and installing.** These are separate steps.

1. `forge deploy` packages the code and uploads it to an environment (development, staging or production). Forge [compiles TypeScript and bundles dependencies with Webpack](https://developer.atlassian.com/platform/forge/manifest-reference/packaging/), so we write TypeScript directly. The bundler reads `tsconfig.json`, so it must not set `noEmit`.
2. `forge install` puts a deployed version on a site, once for each product. We installed on Jira and on Confluence, because the page-updated trigger belongs to Confluence.

Versions have a major and a minor part. Adding scopes made a **major** version (2.0.0 to 3.0.0). The deploy refused until we passed `--approve MAJOR_VERSION_RULE`, and existing installs would need an admin to approve the upgrade (`forge install --upgrade`). Adding the debug page changed nothing about scopes, so it was a **minor** version (3.1.0) and appeared on the existing install without a reinstall. Read about [major version upgrades](https://go.atlassian.com/forge-major-app-version-upgrades).

**What surprised us.**

- Every Forge app needs a [Developer Space](https://developer.atlassian.com/platform/forge/developer-space/developer-spaces-introduction), created in the Developer Console or with `forge developer-spaces create`.
- A free developer site has no Rovo, so we use a [Forge demo site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/) from `forge site provision`. It includes Rovo and lasts 90 days.
- Forge issue panels are hidden by default. Users have to find them from the **Apps** button or the **•••** menu.
- The trigger started firing the moment the app was installed, before we wrote any capture code. The logs (`forge logs`) showed one line per Jira action.
- The template that `forge create` produced is JavaScript, and it includes an `AGENTS.md` aimed at AI agents. We converted the code to TypeScript and left `AGENTS.md` out of the repo.

**Read more.** [Getting started with Forge](https://developer.atlassian.com/platform/forge/getting-started/) and the [Jira events reference](https://developer.atlassian.com/platform/forge/events-reference/jira/).
