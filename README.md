# Intent Flow

An Atlassian Forge app for [Codegeist 2026](https://codegeist2026.devpost.com/) that guesses what a Jira user is implicitly trying to do on an epic, shows why, and offers one-click next steps.

**Status:** working on a Forge demo site. Opt-in, activity capture, the two original intents, the panel with one-click apply, the Confluence and Jira readers, and the Rovo agent have all been tested live. The Rovo agent's read action is also exposed as an MCP tool (Rovo MCP is Preview). Not built: the Teamwork Graph reader. The plan and its progress are in [`.kiro/specs/intent-flow`](./.kiro/specs/intent-flow), and the submission text is in [`docs/submission.md`](./docs/submission.md).

## What it does

Intent Flow looks at a user's recent Jira and Confluence activity on one epic, reads the current status of the epic's child issues, and applies scoring rules to decide between five intents:

- **Preparing to split the epic**, for example after repeated edits to a linked spec and many comments on child issues.
- **Sitting on an unacknowledged blocker**, for example when child issues have been In Progress for more than 7 days and the epic has gone quiet.
- **Work waiting in review**, when child issues have sat in a review status for more than 5 days.
- **The spec changing under work in progress**, when linked Confluence pages keep changing while child issues are in progress and little is being discussed.
- **Handing off work without context**, when you reassign an issue to someone else without moving its status or leaving a note.

For each guess it shows the evidence ("Why I think this"), a confidence, and suggested Jira actions that you confirm before anything changes. A Rovo agent reads the same data, including what the comments and page edits say, answers in chat, and can record its own assessment with its reasoning. The app checks that assessment against the recorded events before showing it next to the rule-based result.

The app calls no external model, declares no external network access, and does not use Forge Remote.

## How it works

- **Capture:** Forge triggers record your Jira issue updates, status changes, comments and reassignments, only after you opt in.
- **Reading at inference time:** the app reads the current status of the epic's child issues, and your recent edits to the Confluence pages linked to the epic or its children, from their version history.
- **Features:** pure functions turn the events and the child-issue snapshot into numbers, including how long the epic has been quiet.
- **Inference:** a registry of intents, each with a score, an evidence rule and an action rule. Adding an intent adds one registry entry.
- **Surfaces:** a collapsible group on the epic, the same view as an issue panel and as a page under your apps, and a Rovo agent with two actions.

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

1. **Open an epic.** **Intent Flow** appears as a collapsible group on the right side of the issue, under the fields. Expand it. You can also open **Intent Flow** from your apps in Jira's main navigation and type an epic key.
2. **Opt in.** The panel explains what is recorded and where it is stored. Nothing is recorded or read until you opt in.
3. **Work on the epic**, or load demo activity (see below). The panel shows the most likely intent, its confidence, and "Why I think this": your events, and findings about the child issues. Below 60% it shows only the closest match and no suggestions.
4. **Apply a suggestion.** A confirmation lists the exact Jira change, such as the summaries of the child issues it would create. Nothing changes until you confirm, and a suggestion can be applied only once.
5. **Ask the Rovo agent.** In Rovo chat, pick the **Intent Flow** agent and ask "What am I probably trying to do on PROJ-12?" It answers from the same data, can disagree with the rules, and can record its own assessment, which then appears in the panel in its own section. The agent cannot change Jira.
6. **Opt out** at any time from the panel. This deletes your recorded activity and results.

## Demo activity

A fresh install has no history, so the panel has a **Load demo activity** button. It writes 12 events that look like someone preparing to split the epic: three edits to a linked page, five comments on child issues and four updates, spread over two days and shifted so the newest is now. They are marked **Demo data** wherever they appear. Loading them again replaces the earlier demo events, so there is only ever one copy, and your real activity is kept. Opting out deletes them with everything else.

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
Built with Kiro.
