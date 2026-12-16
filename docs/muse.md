# Muse prep notes

Written Wed Dec 16, 2026 (~11:40am Taipei) from the official pages read that morning. Facts are sourced; opinions are marked as such. Nothing here is project code.

## Deadlines (Taipei time)

- Fireworks: submissions due **Mon Dec 21, 3:59pm** on HackerSquad (07:59 UTC). Submissions open Fri Dec 18.
- Codegeist: due **Wed Dec 23, 4:00am** (Dec 22, 12:00pm PT). Aim for Dec 21 or Dec 22 daytime, ahead of Dad's birthday.

Fireworks sessions (schedule changed since Dec 11; times from the official site, converted):

- Thu Dec 17, 12:00am: technical office hours
- Thu Dec 17, 10:00am: early demos
- Fri Dec 18: prototype showcase, submissions open
- Sat Dec 19, 11:00am: submission walkthrough
- Mon Dec 21, 2:00am: submission office hours

## What each event needs from the same repo

| | Fireworks | Codegeist |
| --- | --- | --- |
| Newness | Project started on/after Mon Dec 14, built with Nexus | New, or rebuilt on Forge, since Oct 27 |
| Code | Public GitHub repo | Forge app with manifest and at least one Forge module, integrating Jira / Confluence / JSM / Bitbucket / Teamwork Graph / Rovo |
| Access | Working project shown in the video | Installation link plus setup instructions |
| Video | Problem, walkthrough incl. how Nexus was used, working demo with a real input, and the line "My favorite feature about Fireworks Nexus is..." with an example. Length rule still pending | Public YouTube, under 5 minutes |
| Proof | Redacted Nexus dashboard screenshot from the registered account (models used, usage in the build window), plus a short note linking usage to the project | Category choice, bonus prize materials, explanation of how it meets the tech requirement |

Fireworks notes:

- Build with the Nexus account on the same email as the application (git@ address); the usage proof comes from that account. The site says verification steps will be posted before submissions open.
- Prizes are split by track (Startup / Indie) and by model option (open-weight only / open + closed), three podium spots each. Indie 1st $11,000; Startup 1st $16,000. So the model option picked in Nexus decides which stream you compete in.
- Final judging criteria and weights were listed as pending when I read the rules Dec 11; worth a re-check. Token count and spend earn no points (rules, Dec 11).
- The daily LinkedIn/X challenges only unlock Ultra-fast mode. The rules say optional challenges earn no judging points.
- Rules ask you to disclose material AI assistance and identify prior work.

## Forge quick start (macOS)

1. Node 22.x or 24.x LTS via nvm (Atlassian says the macOS installer causes permission errors).
2. `npm install -g @forge/cli`, then `forge --version`. Never with sudo.
3. Create a scoped API token at id.atlassian.com (app: Forge), then `forge login`.
4. `forge create` (template e.g. `jira-issue-panel-ui-kit`).
5. `forge deploy`, then `forge install --demo-site`. The demo site comes with seeded data and enterprise Jira, Confluence, JSM and Rovo, active 90 days. Useful: you get realistic issues without inventing a team.
6. `forge tunnel` for hot reload and live logs.

Docs: https://developer.atlassian.com/platform/forge/getting-started/ and https://developer.atlassian.com/platform/forge/build-a-hello-world-app-in-jira/

## Behavioral signals Forge really gives you

From https://developer.atlassian.com/platform/forge/events-reference/jira (scope `read:jira-work`):

- `avi:jira:viewed:issue`: sent every time a user views an issue; payload has the viewing user. This is the only passive, non-edit signal.
- `avi:jira:updated:issue`: changelog with from/to; readable labels for status, priority, description, due date, parent, etc.; `jiraEventTypeName` subtype (e.g. issue_resolved, issue_moved).
- `avi:jira:assigned:issue`, `avi:jira:mentioned:issue` (mentioned account IDs), `avi:jira:created:issue`, `avi:jira:deleted:issue`.
- Also: comments, issue links (blocks / relates), worklogs, attachments, workflow transitions.

Manifest shape (from the trigger module reference):

```yaml
modules:
  trigger:
    - key: intent-signals
      function: ingest
      events:
        - avi:jira:viewed:issue
        - avi:jira:updated:issue
        - avi:jira:assigned:issue
        - avi:jira:mentioned:issue
      filter:
        ignoreSelf: true
  function:
    - key: ingest
      handler: index.ingest
```

## Where the Gemini plan in ideation.md needs a check

1. **"Sub-second proactive UI updates" does not hold on the ingest side.** Atlassian's trigger reference says events may take up to 3 minutes to reach the app. Fast inference can make the panel feel instant when the user opens it, but the signal itself can lag. Design for "ready when you next look", not "reacts as you click".
2. **`forge tunnel` only forwards your own traffic.** Multi-user behavior on the dev site will not show up in the tunnel; deploy to test with a second user.
3. **Installation link needs a production deploy.** Sharing is enabled in the developer console after `forge deploy -e production`, and asks for app details. Leave an hour for this, not ten minutes.
4. **Marketplace bonus conflicts with the install link.** Atlassian says apps submitted for Marketplace listing cannot be shared by installation link. I would skip that bonus.
5. **Stacking three bonus prizes (Rovo + Teamwork Graph + MCP):** I have not checked whether one entry can win more than one bonus. Each one is extra surface to build and demo, so pick at most one until the core works.
6. **"10,800+ registrants"**: not verified by me.
7. **Also not verified by me:** Confluence event names, Teamwork Graph API access from a hackathon dev site, and whether a Forge function can call a Fireworks model endpoint directly (it would need an external fetch permission in the manifest). Check these before the design depends on them.

## My suggestion on scope (opinion)

Five days, new platform, two submissions. I would cut to:

- **Jira only, backend 100% inside Forge.** No Forge Remote, no PyTorch service. Every extra moving part is something judges have to install.
- **One scenario.** The "knowledge gap" one fits the real signal best, because `viewed` is the signal you have that nobody else uses: repeated views of related issues with no edits, by someone not assigned, is a readable trace of "trying to understand X".
- **One surface.** An issue panel that says what it inferred, shows the evidence trail, and offers one action. Showing the evidence is the HCI part and the part that separates this from a chatbot.
- **One optional bonus:** Rovo agent, only if the core works by Sat Dec 19.
- **Inference:** start with simple sequence features plus an LLM to name the intent. A learned sequence model is a research question, and there is no real historical data on a demo site to train it on.

Rough days: Wed scenario + Forge hello world on the demo site; Thu ingest events into storage; Fri inference + panel; Sat polish, production deploy, install link; Sun videos; Mon submit Fireworks; Tue submit Codegeist.
