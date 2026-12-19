# Intent Flow: Codegeist 2026 submission draft

A draft of the written explanation for Devpost. Check the section names and bonus categories against the Devpost submission form before pasting, because we could not read the Devpost pages directly.

## Intended user, problem and approach

**Intended user.** Anyone who owns or works on a Jira epic: a developer, a tech lead or a product manager.

**Problem.** The costly moments in a project are often silent. Work stalls, or an epic grows too big, and nobody updates Jira, because updating it feels like admin. The signals are there, scattered across edits to a spec page, comments on child issues and tickets that have sat in progress for a week, but nobody puts them together until a deadline slips. Aging in-progress and review tickets are a commonly cited warning sign in practitioner writing on Jira ([example](https://dev.to/mtzanida/jira-red-flags-hit-5-proven-responses-to-unblock-fast-cf1)).

**Approach.** Intent Flow reads those signals for you, on one epic, and says what you seem to be trying to do, with the evidence and a concrete next step you can apply in one click. Today it recognizes two intents: preparing to split the epic, and being stuck on an unacknowledged blocker. A Rovo agent reads the same data, including what the comments and page edits actually say, and can give its own view.

## What it does

- **Opt-in first.** Nothing is recorded or read until the user opts in. Opting out deletes their data.
- **Captures activity** with Forge triggers: issue updates, status changes and comments on the epic and its children.
- **Reads what events cannot show**, when it runs: the current status of the child issues (which have gone 7 days in progress, or 5 days in review, without moving), and the user's own recent edits to the Confluence pages linked to the epic or its children.
- **Explains itself.** The panel on the epic shows the intent, a confidence, and "Why I think this": the events and findings behind the guess. Below 60% it shows only the closest match and no suggestions.
- **Suggests and applies.** For a split, it proposes child issues. For a blocker, it proposes a status-check comment. A confirmation shows the exact change, and a suggestion can be applied only once.
- **A Rovo agent** answers "What am I probably trying to do?" from the same data, says whether it agrees with the rules and why, and can record its own assessment, which the panel shows in its own section.
- **Demo activity.** A fresh install has no history, so one button loads clearly labeled demo activity.

## How we built it

- **Forge only.** Forge functions, Forge storage, UI Kit, Jira and Confluence REST calls made as the signed-in user, and a Rovo agent with two actions. No external network access, no external model, no Forge Remote. Forge reports the app as eligible for Runs on Atlassian.
- **Rules plus an agent.** The baseline is a set of transparent scoring rules over counts and timings, held in a registry so a new intent is one new entry. The Rovo agent adds what the rules cannot do: read the text.
- **Tests.** About 200 automated tests, including property-based tests (fast-check) for the core rules: consent gating, deduplication, the event window, scoring, validation of agent input, and that applying twice changes nothing. A test follows the imports of the Rovo action handlers and fails if they can reach the code that writes to Jira.
- **Spec first.** Requirements, a design and a task list were written before the code and kept up to date as live testing changed things. They are in `.kiro/specs/intent-flow`.

## Challenges

- **Triggers and storage are separate for each product.** A Confluence page update reaches only the Confluence installation, so the Jira-side app could not capture it. We read page edit history from Confluence when an inference runs instead.
- **Jira stores a linked Confluence page in two different ways**, depending on where the link was made. Our first reader handled only one.
- **Forge issue panels are hidden by default**, and on our site we could not open ours from the issue. A visible issue context group fixed it.
- **The Rovo agent kept asking a user who had opted in to opt in.** The user id was in a different place in the action's context than we assumed. A one-line log of the context's key names found it.
- **A model copies what you hand it.** The agent's first assessment repeated the rule score. Asking it to judge from the text, and requiring its reasoning, made it a second opinion.

## Accomplishments

- It works end to end on a live site: opt in, capture, both readers, a confident result, apply, and the Rovo agent recording its own assessment.
- The agent cannot change Jira, and that is enforced by a test, not just by its prompt.

## What we learned

`LEARNING.md` in the repository has the details, capability by capability: the manifest and versions, storage, triggers, UI Kit surfaces, JQL history operators, Jira remote links, the Confluence version API and Rovo actions.

## What's next

- More intents from the same registry: review limbo, spec drift (a linked page edited while child issues are in progress), silent handoffs and reopen loops.
- Related context from the Teamwork Graph, and an MCP tool so external agents can ask for the intent.
- Tuning the score weights on real data instead of hand-set values.

## Bonus categories

| Category | How Intent Flow fits |
|---|---|
| Rovo agents | A Forge Rovo agent with a read action and a record action. The agent forms its own view from the text and records it, with validation and a separate panel section. |
| Teamwork Graph | Not used. The related-context reader is designed but not built. |
| Atlassian MCP | Not used. Planned as a future step. |

## Built with

Atlassian Forge, UI Kit, Rovo, Jira and Confluence REST APIs, TypeScript, Vitest, fast-check.

## Use of AI tools

- **Ideation:** with Google Gemini and Muse (`docs/gemini.md`, `docs/muse.md`).
- **Specs and code:** the requirements, design, task list, code, tests and these notes were written with Kiro, an AI coding assistant, under the author's direction and review. The author ran every live test on the demo site.
- **App icon:** generated with ChatGPT.
- **In the app:** the Rovo agent uses the language model Atlassian provides to Rovo agents. The app itself calls no model.
