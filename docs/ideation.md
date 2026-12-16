# Ideation

[Google Gemini](https://share.google/aimode/HFz2GilM9k14MBml7)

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
