# Ideation

[Google Gemini](https://share.google/aimode/ld1h6O8djHuDJQB12)

* * *
I am considering joining either or both hackathons https://codegeist2026.devpost.com/ and https://ultra-fast-buildathon.fireworks.ai/

* * *
**I would prioritize the**

[Fireworks Ultra-fast Buildathon](https://ultra-fast-buildathon.fireworks.ai/)

**first, and only take on Codegeist 2026 if you want to double-dip by building an Atlassian app using Fireworks Nexus.** Because both deadlines fall within 36 hours of each other (December 20 vs. December 22, 2026), splitting your effort across two completely separate projects in under a week will spread you thin. 

Side-by-Side Comparison

| Attribute | Fireworks Ultra-fast Buildathon | Atlassian Codegeist 2026 |
| --- | --- | --- |
| **Submission Deadline** | **Sun, Dec 20, 2026 @ 11:59 PM PST** (Mon, Dec 21, 07:59 UTC) | **Tue, Dec 22, 2026 @ 12:00 PM PST** |
| **Core Requirement** | Start a **new project** this week using **Fireworks Nexus** (`nexus claude`, `nexus codex`, etc.) | Build on **Atlassian Forge** integrating Jira, Confluence, JSM, Bitbucket, Rovo, or Teamwork Graph |
| **Tech Flexibility** | **High.** Build any domain (interactive tools, creative/visual apps, agents) with your own coding workflow | **Constrained.** Must follow Forge serverless architecture, manifest schemas, and Atlassian UI/API patterns |
| **Prize Pool & Odds** | **$100K total** ($16K 1st in Startup, $11K 1st in Indie, plus $10K bonus pool); smaller cohort | **$120K+ total** ($15K × 3 1st place, $8K × 3 2nd, $5K × 3 3rd, plus 24 × $1.5K bonus prizes); 10,800+ registrants |
| **Deliverables** | Working project + demo video on HackerSquad | Forge installation link + public YouTube demo (<5 min) + written explanation on Devpost |

* * *
Why Fireworks Fits Best (and How to Combine Both)

-   **Zero platform friction.** The

    [Fireworks Ultra-fast Buildathon](https://ultra-fast-buildathon.fireworks.ai/)

    lets you stay in your existing coding setup (such as Claude Code) and build in domains where you already have deep leverage—like interactive visual authoring, creative tools, or multi-agent workflows—without spending days learning Atlassian Forge boilerplate.

-   **Better time-to-polish ratio.** With roughly 5 to 7 days left, a well-crafted, end-to-end interactive prototype on Fireworks will showcase stronger execution than rushing through Forge permissions, deployment pipelines, and Atlassian app packaging.

-   **The "Two-for-One" Option.** Neither event forbids overlapping with another hackathon as long as the project is newly built during the window and satisfies each event's core requirement. If you specifically want to target

    [Codegeist 2026](https://codegeist2026.devpost.com/)

    (for example, building a visual diagramming/storyboarding agent for Confluence or an MCP/Rovo tool for Jira), you can develop the entire Forge app using **Fireworks Nexus** as your coding agent router—submitting to Fireworks on Sunday night and refining the Forge packaging/demo video for Codegeist by Tuesday noon.⁠Fireworks AI +1 [](https://ultra-fast-buildathon.fireworks.ai/rules)


If you'd like to brainstorm project ideas or map out a build schedule, let me know:

-   Whether you want to focus **solely on Fireworks** or try the **combined Forge + Nexus** approach
-   What **problem space or prototype** you're leaning toward (e.g., creative/visual authoring, dev tools, or agentic workflows)

* * *
One rough idea I have is to deduce user "intents" from their past actions and use that information to better predict their future behaviors and serve them in the future, such as in Atlassian workflows. In particular, these intents might not have been explicitly expressed, and to deduce them implicitly via machine learning or whatever methods.

* * *
Your idea—inferring latent user intent from historical behavior to drive proactive workflow assistance—is an ideal fit for the combined Forge + Fireworks Nexus strategy, directly aligning with Codegeist’s "Build with context" theme and bonus tracks. Rather than building a generic chatbot that waits for explicit prompts, you can build an implicit intent engine that observes behavioral traces across Atlassian tools and anticipates the user's next workflow step.

1. Concrete Atlassian Workflow Use Cases

Instead of trying to model every possible behavior in a 5-to-7-day sprint, anchor your prototype on one crisp, high-value behavioral loop:
* Implicit Scope Creep & Blocker Predictor (Jira + Confluence): Observe sequences of actions—such as a developer repeatedly editing a Confluence design doc, commenting on specific edge-case Jira tickets, or delaying status transitions—to deduce the latent intent "unacknowledged architectural risk" or "preparing to split this epic." The agent proactively drafts follow-up tickets, flags dependencies, or pre-populates a risk-review Confluence page before the user asks.
* Latent Knowledge Gap & Onboarding Copilot (Teamwork Graph + Rovo): Track patterns of rapid search queries, repeated visits to related Confluence pages without editing, and unanswered ticket mentions to infer "trying to understand undocumented service X." Instead of waiting for a question, a Rovo agent or Jira panel surfaces the exact missing context, relevant past PRs/issues, and the right teammate to ask.
* Cross-Tool Context Handoff (Bitbucket + Jira): Detect when a developer switches branches, leaves specific review comments, or re-opens similar bug classes to infer "refactoring module Y for performance" and automatically stage the corresponding Jira sub-tasks and release-note drafts.

2. Technical Architecture (Built for Speed & Hackathon Judging)

To make this doable in under a week while hitting bonus prize criteria for both hackathons:
1. Behavioral Signal Ingestion (Atlassian Forge + Teamwork Graph):
	* Use Forge event triggers (avi:jira:updated:issue, avi:confluence:updated:page, etc.) and the Atlassian Teamwork Graph API to collect a structured event stream of user actions (edits, transitions, comments, co-occurring artifacts).
	* Note on Teamwork Graph: Because Atlassian restricts arbitrary runtime Cypher queries in favor of typed curated GraphQL queries, pull user-centric context via curated queries and store fine-grained behavioral sequences in Forge Storage or an external Forge Remote backend. [1] (https://developer.atlassian.com/platform/teamwork-graph/), [2] (https://community.developer.atlassian.com/t/reading-the-teamwork-graph-api-from-a-forge-rovo-agent-the-failures-that-return-http-200-or-an-empty-list/103629), [3] (https://developer.atlassian.com/platform/forge/call-the-teamwork-graph-api/), [4] (https://ace.atlassian.com/events/details/atlassian-atlassian-developers-presents-codegeist-2026-explore-forge-remote-agents/), [5] (https://leanzero.net/tutorials/atlassian-teamwork-graph-api-forge-rovo-agent)
2. Latent Intent Inference Engine (ML + Fast LLM Synthesis):
	* Sequence Embedding / Clustering (Lightweight ML): Represent each user's recent action window \((a_{t-k}, \dots, a_t)\) using dense embeddings (combining action type, temporal gaps, and artifact text). Use lightweight sequence modeling, Markov/transition probabilities, or contrastive clustering against historical workflow trajectories to surface candidate latent states.
	* Intent Hypothesis & Action Generation: Pass the top behavioral trajectory clusters into a fast reasoning model to articulate the implicit intent (e.g., "Preparing for release readiness freeze") alongside a confidence score and 1-click executable actions.
3. Proactive Delivery (Rovo Agent + Forge UI):
	* Expose the inferred intent via a Jira Issue Panel / Confluence Context Card (showing "Why I think you're doing this" with visual behavioral evidence + 1-click "Apply suggested workflow" buttons) and a Rovo Agent (rovo:agent / rovo:action) so users can converse with or assign tasks to the intent engine. [1] (https://codegeist2026.devpost.com/), [2] (https://ace.atlassian.com/events/details/atlassian-atlassian-developers-presents-codegeist-2026-explore-forge-remote-agents/)
4. Fireworks Nexus Integration (Dual-Hackathon Leverage):
	* Build the entire codebase using Fireworks Nexus (nexus claude or nexus codex) to satisfy the Fireworks Buildathon build requirement.
	* If you host the intent-inference engine as a Forge Remote service, you can also route real-time intent classification and next-action synthesis through ultra-fast Fireworks models to showcase sub-second proactive UI updates. [1] (https://ultra-fast-buildathon.fireworks.ai/)

3. Why This Scores High on Judging Rubrics

* Atlassian Codegeist 2026 ($120K pool): Hits the core "turn connected context into powerful new apps" theme, and naturally qualifies for multiple $1,500 bonus categories simultaneously—specifically Best Agents (Rovo/Assignable agents), Best apps with Teamwork Graph integration, and Best app with Atlassian MCP (if you expose your intent-inference tool via rovo:mcp). [1] (https://codegeist2026.devpost.com/rules), [2] (https://codegeist2026.devpost.com/), [3] (https://youthworkshub.org/34789)
* Fireworks Ultra-fast Buildathon ($100K pool): Demonstrates a high-frequency, low-latency interactive loop where speed matters—proactive UI predictions only feel magical when behavioral sequence inference happens near-instantaneously as the user works. [1] (https://ultra-fast-buildathon.fireworks.ai/)
If you'd like to narrow this down into an actionable build plan for the next few days, let me know:
* Which specific Atlassian workflow (e.g., Jira issue triage/splitting, Confluence spec authoring, or cross-tool developer handoffs) feels most compelling to prototype
* Whether you want to keep the backend 100% inside Forge or use a Forge Remote server (e.g., Python/PyTorch) for the sequence/ML modeling

* * * 
What are typical user-side pain points around stalled work and handoffs for Atlassian Jira and Confluence? We can use this information to help decide what kinds of intents need to be derived.

* * *
The most costly bottlenecks in Jira and Confluence happen during "silent" state changes—when work is functionally blocked or handed off in reality, but the ticket status and documentation never get updated. Because developers and PMs treat updating Jira fields as administrative overhead, teams lose visibility until a deadline slips. [1] (https://community.atlassian.com/forums/discussion/3199063/how-to-identify-and-eliminate-bottlenecks-before-they-become-critical), [2] (https://shanicejones.com/jira-is-a-microcosm-of-whats-broken-in-software-development/), [3] (https://community.atlassian.com/forums/discussion/3138593/10-jira-status-anti-patterns-and-the-10-minute-fix-for-each), [4] (https://dev.to/mtzanida/jira-red-flags-hit-5-proven-responses-to-unblock-fast-cf1), [5] (https://dev.to/alina_chyzh_/why-developers-hate-jira-and-how-to-make-it-dev-friendly-again-67j), [6] (https://lsagileworks.com.br/articles/en/common-jira-workflow-mistakes-that-hide-delivery-risks.html)
Below are the primary user-side pain points around stalled work and handoffs, paired with the exact implicit intents your ML/agentic system can infer from behavioral traces to solve them.

1. "Silent" Handoffs (Assignee Bounces Without Context)

- The Pain Point: Users reassign a ticket (e.g., from Dev to QA, or Dev to Security/Design) without changing the workflow status or leaving entry criteria—such as test steps, environment details, or what specifically needs review. The recipient opens the ticket with zero context, causing the task to sit untouched in a queue or bounce back repeatedly.
- Behavioral Signals: Assignee change event + no accompanying status transition + short/empty comment or missing required handoff artifacts.
- Inferred Implicit Intent: "I am handing this off to the next functional stage, but I didn't package the context."
- Proactive Agent Action: Automatically infer the target stage (e.g., Ready for QA), synthesize a structured handoff checklist from recent commits/comments/linked Confluence specs, and prompt the sender with a 1-click "Post handoff summary & update status" card. [1] (https://community.atlassian.com/forums/discussion/3138593/10-jira-status-anti-patterns-and-the-10-minute-fix-for-each), [2] (https://community.atlassian.com/forums/discussion/3199063/how-to-identify-and-eliminate-bottlenecks-before-they-become-critical)

2. Hidden Blockers & "Spinning in Circles"

- The Pain Point: A ticket stays in In Progress for 7+ days without being marked Blocked. Often, the assignee has hit an unstated dependency, an unclear requirement, or a knowledge gap, and is silently searching Confluence or pinging teammates instead of escalating.
- Behavioral Signals: Aging In Progress duration + repeated Confluence searches/page views without edits + cross-referencing older resolved tickets or commenting questions on a parent Epic.
- Inferred Implicit Intent: "I am stuck on an undocumented dependency or ambiguous requirement and trying to unblock myself."
- Proactive Agent Action: Surface the exact missing context (related Confluence paragraphs, past similar issues, and the domain expert who authored them) or offer to split the blocker into a tracked dependency ticket and suggest a "swarm" partner. [1] (https://dev.to/mtzanida/jira-red-flags-hit-5-proven-responses-to-unblock-fast-cf1)

3. Confluence-to-Jira Drift (Spec Edits That Never Become Tasks)

- The Pain Point: Product managers and engineers iterate heavily on a Confluence spec or meeting notes—changing edge cases, scope, or acceptance criteria—after Jira tickets have already been created. Developers build against stale ticket descriptions, leading to QA reopens and rework loops.
- Behavioral Signals: High-frequency edits or comment threads on a linked Confluence page after child Jira issues have moved into In Progress or In Review.
- Inferred Implicit Intent: "The product scope or technical design just shifted, invalidating active sprint work."
- Proactive Agent Action: Diff the Confluence changes against the linked Jira issue descriptions, flag the specific tickets affected by scope drift, and draft updated acceptance criteria or new sub-tasks automatically. [1] (https://community.atlassian.com/forums/discussion/2957983/the-top-7-jira-workflow-challenges-and-how-time-in-status-solves-them), [2] (https://community.atlassian.com/forums/discussion/3199063/how-to-identify-and-eliminate-bottlenecks-before-they-become-critical)

4. Review & Approval Limbo

- The Pain Point: Work piles up in In Review or Waiting for Approval because reviewers lack context on urgency or scope, or multiple approvers wait on one another without clear ownership.
- Behavioral Signals: Ticket enters In Review + high reviewer workload (many assigned reviews) + zero reviewer activity on the ticket or linked PR for >24–48 hours.
- Inferred Implicit Intent: "This review is bottlenecked due to reviewer overload or missing review framing."
- Proactive Agent Action: Generate an executive "TL;DR diff & risk summary" to lower the cognitive load for the reviewer, or recommend rotating the review to an available teammate with relevant file/component history. [1] (https://community.atlassian.com/forums/discussion/2957983/the-top-7-jira-workflow-challenges-and-how-time-in-status-solves-them), [2] (https://community.atlassian.com/forums/discussion/3199063/how-to-identify-and-eliminate-bottlenecks-before-they-become-critical), [3] (https://dev.to/mtzanida/jira-red-flags-hit-5-proven-responses-to-unblock-fast-cf1)

5. Reopen & Ping-Pong Loops (Vague Exit Criteria)

- The Pain Point: Tickets bounce repeatedly between In Progress → In Review / QA → Reopened because "Done" means different things to the developer, QA, and PM.
- Behavioral Signals: Multiple backward transitions (Review/QA \(\rightarrow \) In Progress) on the same issue or cluster of issues within a sprint.
- Inferred Implicit Intent: "There is a mismatch in acceptance criteria or missing pre-handoff verification."
- Proactive Agent Action: Analyze the rejection comments across the loop, extract the missing verification criteria, and enforce a lightweight pre-handoff checklist before the next forward transition. [1] (https://community.atlassian.com/forums/discussion/2957983/the-top-7-jira-workflow-challenges-and-how-time-in-status-solves-them), [2] (https://community.atlassian.com/forums/discussion/3199063/how-to-identify-and-eliminate-bottlenecks-before-they-become-critical), [3] (https://www.youtube.com/watch?v=Q06kEuyA5qM&t=48)

Summary Mapping for Your Prototype

| **Observed Behavioral Trace** | **Inferred Latent Intent** | **Proactive System Intervention** |
| --- | --- | --- |
| Assignee changed, status unchanged, terse comment | Unstructured cross-role handoff | Auto-draft handoff brief + suggest status transition |
| Long `In Progress` + repeated Confluence reads/searches | Unstated blocker / knowledge gap | Surface relevant docs/experts or draft blocker sub-task |
| Confluence spec edited while linked Jira tickets are active | Silent scope creep / spec drift | Alert assignee + generate ticket diff / new sub-task |
| `In Review` > 24h + overloaded assignee | Review queue bottleneck | Generate quick-review summary or suggest backup reviewer |

Which 1 or 2 of these behavioral loops (for example, Confluence-to-Jira Spec Drift or Silent Handoffs & Hidden Blockers) would you like to center your demo around so we can design the exact event features, ML inference logic, and Forge + Fireworks architecture?

## Notes

### [Connecting Jira and Confluence](https://share.google/aimode/iqSAREPydKfVDmaiV)
 
 Here is a clean, step-by-step summary of the workflow that worked for your setup on the same Atlassian Cloud site:

1. Confirm Both Apps Share the Same Site

- Verify that both Jira (your-site.atlassian.net/jira/...) and Confluence (your-site.atlassian.net/wiki/...) live under the exact same .atlassian.net URL, which enables automatic two-way linking without manual Application Links.

2. Link From a Jira Ticket (Native Attachment)

- Open the Jira ticket in full-page view (.../browse/KEY-123).
- Click the + (Add) button below the ticket summary (avoid the chain-link 🔗 icon, which defaults to external Web Links).
- Select Add attachment (or Docs / Page inside that menu) and search for or pick your Confluence page so it attaches with live two-way sync.

3. Link From a Confluence Page (Reverse / Two-Way Sync)

- Open your Confluence document and paste the Jira ticket URL (or type /jira to insert the ticket), then publish/update the page.
- Refresh the Jira ticket—the Confluence page automatically appears under the ticket's attachments list.

Key Distinction to Keep in Mind

- Jira Space (formerly Jira Project, /jira/) holds work items, boards, and sprints, while Confluence Space (/wiki/) holds documentation. Linking happens directly at the ticket-to-page level rather than through Jira's global "Manage spaces" directory.
Would you like me to:
Format this into a copy-pasteable team SOP / onboarding note for ConfluenceShow how to automate page creation and linking when a new Jira ticket is created

