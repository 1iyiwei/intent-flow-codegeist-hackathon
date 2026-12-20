# Intent Flow: Codegeist 2026 submission draft

## General info

\* Project name

Intent Flow

\* Elevator pitch

A Jira and Confluence app with a Rovo agent that deduces what you are trying to do on an epic from your activity, shows why, and turns it into one confirmed next step.

## Project details

For public project page

Information entered below will appear on your public project page.

* * *

### Project Story

#### Inspiration

Users often get frustrated or confused, and yet tools such as Jira and Confluence don't always capture their implicit needs and intentions. We inject intelligence into these tools to capture them, without asking the user to write anything down.

**Intended user.** Anyone who owns or works on a Jira epic: a developer, a tech lead or a product manager.

**Problem.** The costly moments in a project are often silent. Work stalls, or an epic grows too big, and nobody updates Jira, because updating it feels like admin. The signals are there, scattered across edits to a spec page, comments on child issues and tickets that have sat in progress for a week, but nobody puts them together until a deadline slips. Aging in-progress and review tickets are a commonly cited warning sign in practitioner writing on Jira ([example](https://dev.to/mtzanida/jira-red-flags-hit-5-proven-responses-to-unblock-fast-cf1)).

#### What it does

**Approach.** Intent Flow reads those signals for you, on one epic, and says what you seem to be trying to do, with the evidence and a concrete next step you can apply in one click. Today it recognizes five intents: preparing to split the epic, being stuck on an unacknowledged blocker, work waiting in review, the spec changing under work in progress, and handing off work without context. A Rovo agent reads the same data, including what the comments and page edits actually say, and can give its own view.

- **Opt-in first.** Nothing is recorded or read until the user opts in. Opting out deletes their data.
- **Captures activity** with Forge triggers: issue updates, status changes, comments and reassignments on the epic and its children. Who an issue was reassigned to is never stored.
- **Reads what events cannot show**, when it runs: the current status of the child issues (which have gone 7 days in progress, or 5 days in review, without moving), and the user's own recent edits to the Confluence pages linked to the epic or its children.
- **Explains itself.** The panel on the epic shows the intent, a confidence, and "Why I think this": the events and findings behind the guess. Below 60% it shows only the closest match and no suggestions.
- **Suggests and applies.** For a split, it proposes child issues. For a blocker, a status-check comment. For work stuck in review, a note asking who is reviewing it. For a changing spec, a note on the in-progress tickets naming the page. For a silent handoff, a handoff-note checklist. A confirmation shows the exact change, and a suggestion can be applied only once.
- **A Rovo agent** answers "What am I probably trying to do?" from the same data, says whether it agrees with the rules and why, and can record its own assessment, which the panel shows in its own section.
- **An MCP tool.** The agent's read action is also exposed through Rovo MCP, so a custom agent built in Rovo Studio, or an outside MCP client, can ask an epic's intent. Only reading is exposed.
- **Demo activity.** A fresh install has no history, so one button loads clearly labeled demo activity.

#### How we built it

- **Forge only.** Forge functions, Forge storage, UI Kit, Jira and Confluence REST calls made as the signed-in user, a Rovo agent with two actions, a Rovo MCP module, and a weekly scheduled trigger for Atlassian's personal data reporting. No external network access, no external model, no Forge Remote. Forge reports the app as eligible for Runs on Atlassian.
- **Rules plus an agent.** The baseline is a set of transparent scoring rules over counts and timings, held in a registry so a new intent is one new entry. The Rovo agent adds what the rules cannot do: read the text.
- **Tests.** About 225 automated tests, including property-based tests (fast-check) for the core rules: consent gating, deduplication, the event window, scoring, validation of agent input, and that applying twice changes nothing. A test follows the imports of the Rovo action handlers and fails if they can reach the code that writes to Jira.
- **Spec first.** Requirements, a design and a task list were written before the code and kept up to date as live testing changed things. They are in `.kiro/specs/intent-flow`.

#### Challenges

- **Triggers and storage are separate for each product.** A Confluence page update reaches only the Confluence installation, so the Jira-side app could not capture it. We read page edit history from Confluence when an inference runs instead.
- **Jira stores a linked Confluence page in two different ways**, depending on where the link was made. Our first reader handled only one.
- **Forge issue panels are hidden by default**, and on our site we could not open ours from the issue. A visible issue context group fixed it.
- **The Rovo agent kept asking a user who had opted in to opt in.** The user id was in a different place in the action's context than we assumed. A one-line log of the context's key names found it.
- **A model copies what you hand it.** The agent's first assessment repeated the rule score. Asking it to judge from the text, and requiring its reasoning, made it a second opinion.
- **A tool does not carry its agent's prompt.** A custom agent calling our MCP tool showed internal references and treated demo events as real, because it never saw our agent's instructions. The rules that matter now travel in the tool's own output.

#### Accomplishments

- It works end to end on a live site: opt in, capture, both readers, a confident result, apply, and the Rovo agent recording its own assessment.
- The agent cannot change Jira, and that is enforced by a test, not just by its prompt.
- It meets Atlassian's privacy requirements for apps that store personal data: opt-in, opt-out that deletes, and a weekly report to Atlassian's personal data reporting API that erases closed accounts' data.

#### What we learned

`LEARNING.md` in the repository has the details, capability by capability: the manifest and versions, storage, triggers, UI Kit surfaces, JQL history operators, Jira remote links, the Confluence version API, Rovo actions, Rovo MCP and personal data reporting.

#### What's next

- More intents from the same registry: review limbo, spec drift (a linked page edited while child issues are in progress), silent handoffs and reopen loops.
- Related context from the Teamwork Graph.
- Tuning the score weights on real data instead of hand-set values.

#### How to try it

1. Install the app on **both Jira and Confluence** of a site with Rovo, such as a Forge demo site. The Confluence installation lets the app read linked pages.
2. Open a Jira **epic** that has two or three child issues. Intent Flow works on epics only.
3. On the right side of the epic, under the fields, expand **Intent Flow**, and choose **Opt in**.
4. Choose **Load demo activity**. The result should be "Preparing to split this epic", with the demo rows labeled **Demo data**.
5. Choose **Apply**, read the exact change, and confirm. Three child issues are created under the epic.
6. In Rovo chat, pick the **Intent Flow** agent and ask "What am I probably trying to do on <epic key>?", then "Do you agree? Record your own assessment." Choose **Refresh** on the epic to see the agent's section.
7. Choose **Opt out and delete my data** to clean up.

\* Built with

Kiro, Atlassian Forge, UI Kit, Rovo, Jira and Confluence REST APIs, TypeScript, Vitest, fast-check

"Try it out" links
https://github.com/1iyiwei/intent-flow-codegeist-hackathon

\* Demo video URL

https://youtu.be/NUO-GJn5v3g

\* Provide a URL to an installation link for the judges and review team to test your application.
From [here](https://developer.atlassian.com/console/myapps/2bc5ea36-2cf7-4527-a0e7-587677bc2b83/manage/distribution):

https://developer.atlassian.com/console/install/2bc5ea36-2cf7-4527-a0e7-587677bc2b83?signature=AYABeBmkEeTWQR65U54L%2B4ftOp0AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBm9WTDyAQsO%2FlRzG0kQQR8wAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDL8z6TqGlSYvlGIqAQIBEIA7DShhYZ5LE7jxGnVhZ7FJS1dnl4GORH2oLwxdpdtFJlx7BXC8hfZxUCnW3UtKa6nQeWTauqAlNaTEdysAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEaTdBlpMEYSxn6J3wouk5FAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMuyKU%2FvfPIXIopsYmAgEQgDu2qsHUdDjx5BO2GpSXzQDmwXL4GF2Z7iA1tWjhCeTbMpi2BNJBn4lbUwdDvde2QjbANq8yddZ6iP%2F3jwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAYg5kBnmDV7NmZHljWR9NuMAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwG8lRItYhQeP%2BA55sCARCAO7BLO7X2R9uH85fVcujMeOK6cf%2B9Q49BTFOVi62xhUUj5GbCn8pJj%2FpIRfDoIpb40SV5nlXw2zBKHCxJAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHJX2Tn5XiZqfsyE5zvnsOH%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJrqgF6tvJQjaoFdh8IuCjejIwP%2FbtsqYLg%2BkeGju1o0RvlQdsN4xpxeA3Zpfx4IF62C2YLFgJzTfkrB8stIpyZ7Ds%3D&product=confluence&product=jira

\* App ID located in the Developer Console
How to find your App ID: https://community.developer.atlassian.com/t/where-to-find-your-app-id/93274

2bc5ea36-2cf7-4527-a0e7-587677bc2b83

\* Explain how your project meets the main technology requirement.

The project was built on Atlassian’s Forge platform and integrated with Jira, Confluence, and Rovo. Everything runs on Forge: Forge functions and storage, UI Kit surfaces on Jira epics, Forge triggers on Jira events, Jira and Confluence REST API calls made as the signed-in user, a Forge Rovo agent with two Rovo actions, a Rovo MCP module that exposes the read action as a tool, and a scheduled trigger for personal data reporting. It declares no outside network access, calls no outside model and uses no Forge Remote, and Forge reports it as eligible for Runs on Atlassian.


\* Which Category are you submitting your project into?

Apps for Software Teams

\* Please explain why you chose the above track.

Our intelligence draws on the Jira and Confluence data that software teams use every day: epics, child issues, status changes, review queues, and linked specification pages. It identifies familiar project risks, including epics that have become too large to deliver as a single piece of work, stalled progress, issues that remain in review for several days, specs that change under work already in progress, and tickets handed off without context.

## Bonus category

Only one can be selected. **Selected: Best Agents (Rovo/Assignable agents).** A Forge Rovo agent with a read action and a record action. The agent forms its own view from the text and records it, with validation and a separate panel section.

Also built, not entered: a Rovo MCP module that exposes the read action as a tool. Not used: the Teamwork Graph.

\* Please tell us about your experience building with Forge. What worked well, what did you struggle with, and what would you improve?

**What worked well**

- **No infrastructure.** Functions, storage, triggers and UI on one platform, with no server to run and no outside services, so the app costs nothing to run.
- **Calling Atlassian APIs as the user.** `asUser()` made Jira and Confluence permissions do the authorization for us, and a Jira-side function could read Confluence page history.
- **Demo sites.** `forge site provision` gave us a site with Jira, Confluence and Rovo in minutes.
- **`forge lint`** caught missing scopes and manifest limits before each deploy, and `forge logs` made live debugging possible.
- **Rovo actions** are plain Forge functions, so the agent could share all its logic and tests with the panel.

**What we struggled with**

- **Visibility of issue panels.** A Forge issue panel is hidden by default, and on our site we could not open it from the issue at all. We only found the issue context module by searching.
- **Products are separate.** Triggers and storage are separate for each product installation, so a Confluence page update never reached our Jira-side app. This is documented, but its consequences took a live test to see.
- **Payload and context shapes.** The exact shapes of trigger payloads and of the Rovo action context are only partly documented. The user id for a Rovo action turned out to be in `context.principal`, which we found by logging key names.
- **Two forms of the same link.** Jira stores a linked Confluence page differently depending on where the link was made, and sometimes with a generic title like "Page".
- **Small limits found late.** Rovo action inputs can only be text, numbers or booleans, and action descriptions are limited to 255 characters.

**What we would improve**

- A way to show an issue panel by default, or clearer guidance to use the issue context module.
- Documented, typed shapes for trigger payloads and the Rovo action context.
- A note on the trigger and storage pages about how multi-product apps should share data.
- Structured (list or object) inputs for Rovo actions.

* Which AI tools have you leveraged while working on this project?

- **Ideation:** with Google Gemini and Muse (`docs/gemini.md`, `docs/muse.md`).
- **Specs and code:** the requirements, design, task list, code, tests and documentation were written with Kiro, an AI coding assistant, under the author's direction and review. The author ran every live test on the demo site.
- **App icon:** generated with ChatGPT.
- **In the app:** the Rovo agent uses the language model Atlassian provides to Rovo agents. The app itself calls no model.
