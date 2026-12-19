# Intent Flow

An Atlassian Forge app for [Codegeist 2026](https://codegeist2026.devpost.com/) that guesses what a Jira user is implicitly trying to do on an epic, shows why, and offers one-click next steps.

**Status:** work in progress. The scaffold is deployed. The features below are the plan, tracked in [`.kiro/specs/intent-flow`](./.kiro/specs/intent-flow).

## What it does

Intent Flow watches a user's recent Jira and Confluence activity on one epic, reads the current status of the epic's child issues, and applies scoring rules to decide between two intents:

- **Preparing to split the epic**, for example after repeated edits to a linked spec and many comments on child issues.
- **Sitting on an unacknowledged blocker**, for example when child issues have been In Progress for more than 7 days and the epic has gone quiet.

For each guess it shows the evidence ("Why I think this"), a confidence, and suggested Jira actions that you confirm before anything changes. A Rovo agent can read the same data, answer in chat, and record its own assessment, which the app validates against the recorded events before showing it.

The app calls no external model, declares no external network access, and does not use Forge Remote.

## How it works

- **Capture:** Forge product triggers record your Jira and Confluence activity, only after you opt in.
- **Features:** pure functions turn the recent events and a snapshot of the child issues into numbers.
- **Inference:** a registry of intents, each with a score, evidence rule and action rule. Adding an intent adds one registry entry.
- **Surfaces:** a Jira issue panel, a Rovo agent with two actions, and an optional MCP tool.

The requirements, design and task list are in `.kiro/specs/intent-flow`.

## Setup

You need an Atlassian account, a Forge Developer Space, and a Jira and Confluence site with Rovo. A Forge demo site has all three.

```
npm install -g @forge/cli
forge login
forge site provision        # a demo site with Jira, Confluence and Rovo, active for 90 days
npm install
forge register              # only if you cloned this repo: gives your copy its own app ID
forge deploy
forge install --product jira --site <your-site>.atlassian.net --environment development
forge install --product confluence --site <your-site>.atlassian.net --environment development
```

Check the Forge CLI docs for the Node versions it supports. The app targets the `nodejs26.x` Forge runtime.

## Using the app

> To be completed as the features land (tasks 8 and 9).

Open an epic. **Intent Flow** appears as a collapsible group on the right side of the issue, under the fields. (Forge issue panels are hidden by default in Jira, so the app also adds a visible issue context group.) You can also open **Intent Flow** from your apps in Jira's main navigation, type an epic key, and work from there.

## Replay command

> To be completed (task 9.2). The app will include seeded demo activity, because a fresh install has no history.

## Development

```
npm test            # Vitest and fast-check
npm run typecheck   # TypeScript
npm run lint        # forge lint
```

## Learning notes

[`LEARNING.md`](./LEARNING.md) explains each Atlassian platform capability this app uses, what it does, how Intent Flow uses it, and where the official documentation is.

## Ideation

Ideation with [Gemini](./docs/gemini.md) and [Muse](./docs/muse.md).

Built with Kiro and Claude.
