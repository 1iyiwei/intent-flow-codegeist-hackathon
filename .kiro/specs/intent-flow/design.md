# Design Document

## Overview

Intent Flow is a single Forge app that watches a user's recent Jira and Confluence actions on one epic, condenses them into a compact feature summary, and applies fixed scoring rules to decide what the user is implicitly trying to do: split the epic, or sit on an unacknowledged blocker. The result is an evidence-backed `Intent_Hypothesis` with suggested one-click Jira actions, surfaced through a Jira issue panel, a Rovo agent, and an MCP tool.

The project is built by one person in a few days, so the design narrows scope everywhere it can:

- **One loop.** Every component serves the epic-split / unacknowledged-blocker loop on Jira epics. No Bitbucket, no onboarding copilot.
- **A rules baseline over a registry of intents.** Baseline inference is a pure function from `Window_Features` to a hypothesis. Nothing is trained and the app calls no external model, so it costs nothing to run, is instant, and is deterministic, which makes it easy to test and to explain. Intents live in an `Intent_Registry` that the engine iterates, so the first release ships two intents and adding another is adding one entry (Requirement 17).
- **State, not only events.** Stalled work produces no events, so a trigger-fed history cannot see it. The engine also reads the current statuses of the epic's child issues and measures how long the epic has been idle, and the blocker intent scores from those (Requirement 3.6).
- **One store and one set of triggers per product.** Forge storage and triggers are separate for each Atlassian product, and we confirmed on a demo site that a Confluence page update reaches only the Confluence installation. So Jira activity is captured by Jira triggers into Jira-side storage, and Confluence page edits are read at inference time from the version history of the pages linked to the epic (Requirement 3.9). Consent never has to cross products.
- **Forge-only, no egress, no billing.** All logic runs in Forge functions with Forge storage. The manifest declares no external fetch permission, no Forge LLMs module and no Forge Remote. The Forge LLMs API has no free allowance and bills the developer, so it is deliberately not used.
- **The Rovo agent reasons, Forge validates.** The agent reads the features, the events and the rule-based result through a context action, answers in conversation, and may record its own assessment through a second action. Forge checks that assessment against the recorded events before storing it, and the panel shows it separately from the rule-based result (Requirement 18). The agent's model is the one Atlassian provides to Rovo agents, billed to the site's Rovo credits and not to the developer.
- **Seeded demo.** A fresh install has no history, so a bundled `Seed_Dataset` and a `Replay_Command` populate the Issue Panel immediately, with a visible "Demo data" label.
- **Study notes.** `LEARNING.md` explains each Atlassian platform capability the app uses (Requirement 16).

Possible later upgrade, not part of this spec: an optional Forge LLM step that rewrites the intent label and action text. The pure scoring function would stay the source of truth.

The design maps onto the 19 requirements in `requirements.md`. Requirements 12, 14, 15 and 16 are mostly manifest, repository and process constraints, so they are checked by smoke tests and a checklist rather than modeled as components.

## Architecture

```mermaid
graph TB
    subgraph "Forge App: Intent Flow"
        Trig[Forge Jira Triggers<br/>issue updated and commented]
        EC[Event Capture]
        CM[Consent Manager]
        FE[Feature Extractor]
        TGC[Teamwork Graph Client]
        SNAP[Jira Snapshot Reader]
        PER[Page Edit Reader]
        IE[Inference Engine<br/>Intent Registry + Scoring Rules]
        Panel[Issue Panel<br/>Jira issue panel and issue context modules]
        Rovo[Rovo Agent<br/>Context + Record actions]
        MCP[MCP Tool]
        Replay[Replay Command]
        Store[(Activity Store<br/>Forge storage)]
    end

    TWGraph[Teamwork Graph API]
    JiraREST[Jira REST API]
    ConfREST[Confluence REST API]

    Trig --> EC
    EC --> CM
    EC --> Store
    Panel --> IE
    Rovo --> IE
    Rovo -- "validated assessment" --> Store
    MCP --> IE
    IE --> CM
    IE --> FE --> Store
    IE --> TGC --> TWGraph
    IE --> SNAP --> JiraREST
    IE --> PER --> ConfREST
    PER --> JiraREST
    IE --> Store
    Panel -- "apply action" --> JiraREST
    Replay --> CM
    Replay --> Store
```

### Why Forge-only and rules-only

Forge functions, Forge storage and Forge product triggers cover every need: event capture, persistence, and the Atlassian API calls. An external model would add either a billed Forge LLMs call or an egress permission plus an API key, plus a second thing to secure. Rules give up open-ended labels, and in exchange the baseline path runs inside the function in milliseconds, for free, with the same answer every time. The Rovo agent restores open-ended labels on top of that baseline, without any model call from app code.

### Request flow for an inference

```mermaid
sequenceDiagram
    participant User
    participant Panel as Issue Panel
    participant IE as Inference Engine
    participant CM as Consent Manager
    participant FE as Feature Extractor
    participant TGC as Teamwork Graph Client
    participant SNAP as Jira Snapshot Reader
    participant PER as Page Edit Reader
    participant Store as Activity Store

    User->>Panel: open epic
    Panel->>IE: requestInference(user, epicKey)
    IE->>CM: isOptedIn(user)
    alt not opted in
        IE-->>Panel: opt_in_required
    else opted in
        IE->>SNAP: readJiraSnapshot(epicKey)
        SNAP-->>IE: child statuses, or errored flag
        IE->>PER: readLinkedPageEdits(epicKey, user)
        PER-->>IE: page_updated events, or errored flag
        IE->>FE: buildWindowFeatures(user, epicKey, snapshot, pageEvents)
        FE->>Store: read Activity_Events
        FE-->>IE: Window_Features
        alt insufficient
            IE-->>Panel: insufficient_data
        else sufficient
            IE->>TGC: getRelatedArtifacts(epicKey)
            TGC-->>IE: titles, or errored flag
            IE->>IE: score, select intent, build evidence and actions
            IE->>Store: store Intent_Hypothesis
            IE-->>Panel: hypothesis
        end
    end
    Panel-->>User: render hypothesis or message
```

## Components and Interfaces

### Consent Manager

Owns the `Consent_Record` lifecycle. Every other component reads consent through it, so the gating rule lives in one place.

```typescript
interface ConsentRecord {
  userAccountId: string;
  status: 'opt_in' | 'opt_out';
  updatedAt: string;       // ISO 8601
}

function getConsent(userAccountId: string): Promise<ConsentRecord | null>;
function isOptedIn(userAccountId: string): Promise<boolean>;     // false when no record exists
function optIn(userAccountId: string): Promise<ConsentRecord>;   // Requirement 1.3
function optOut(userAccountId: string): Promise<ConsentRecord>;  // Requirement 1.4
const CONSENT_PROMPT_TEXT: string;                               // Requirement 1.2
```

`optOut` writes the opt-out record first, then deletes the user's `events:{userAccountId}` list every `hypothesis:{userAccountId}:*` key and every `assessment:{userAccountId}:*` key, within 5 seconds. It touches no other user's keys. `Applied_Action` records stay, because they describe changes already made in Jira. The prompt text states the recorded action types, where data is stored, and that no data leaves the Atlassian platform.

### Personal Data Reporter

A weekly scheduled trigger (`personal-data-report`) that meets Atlassian's [user privacy guide](https://developer.atlassian.com/platform/forge/user-privacy-guidelines/) for apps that store personal data (Requirements 1.6, 1.7). It runs once per installation, with no user.

```typescript
function collectAccounts(store: KeyValueStore): Promise<{ accountId: string; updatedAt: string }[]>;
function runPersonalDataReport(deps: { store; report; logger }): Promise<{ reported: number; erased: number; updated: number }>;
```

Every account the app holds data for has a consent record, opted in or out, so the `consent:` keys are the complete list. Each account is reported with the older of its consent time and its oldest stored event. The real `report` is `privacy.reportPersonalData` from `@forge/api`, which pages over the 90-account limit. For an account reported `closed`, the app deletes its events, results, assessments and consent record. Applied-action records hold no account ID, so they stay. An account reported `updated` needs nothing, because the app stores no profile data. The run never acts on an ID it did not report, and logs counts only.

### Event Capture

Subscribes to three Forge Jira events: `avi:jira:updated:issue`, `avi:jira:commented:issue` and `avi:jira:assigned:issue`. A reassignment to someone else, or to nobody, is stored as `issue_assigned`, with no account ID: the new assignee is compared with the person who made the change in memory and then dropped (Requirements 2.6, 2.7). An update that changes the status as well stays `issue_transitioned`. Jira can report one reassignment as both an assigned and an updated event, with times a moment apart, so two `issue_assigned` events of one user on one issue within 60 seconds are one event (Requirement 2.8). An assigned event that is a self-assignment, or that does not say who the issue went to, is skipped, since the matching update event covers it. Each reassignment logs one line with its source event and kind, and no account ID or issue key, because which events carry reassignments on a live site is not fully documented. Confluence page events are deliberately not captured here, because a Confluence trigger runs in the Confluence installation and cannot reach the Jira-side store or the consent record; the Page Edit Reader covers page edits instead. Jira has no separate transition event. A status transition arrives as `avi:jira:updated:issue` with a changelog item for the `status` field (with human-readable `fromString` and `toString`), so the handler stores such an update as `issue_transitioned` and any other update as `issue_updated`. Jira and Confluence also emit `viewed` events, which this release does not capture. For each trigger payload:

1. Ask the Consent Manager. If the user is not opted in, drop the event (Requirements 1.1, 2.1).
2. Normalize the payload into an `Activity_Event`: user account ID, action type, artifact key and type, `epicKey`, timestamp, and an excerpt truncated to 280 characters (Requirement 2.2).
3. Deduplicate on (user, action type, artifact key, timestamp) (Requirement 2.4).
4. Write to `Activity_Store`, then prune that user's events to the newest 200 (Requirement 2.3).
5. On storage failure, log the error with the event identifier and return normally (Requirement 2.5).

`epicKey` is the epic the artifact belongs to. For issue events it comes from the issue's parent or epic link in the payload. For Confluence pages it is resolved on a best-effort basis from links to the epic, and is `null` when it cannot be resolved. Events with `epicKey: null` do not enter any Event_Window. This is an assumption to check against the real trigger payloads during implementation.

```typescript
interface ActivityEvent {
  userAccountId: string;
  actionType: 'issue_updated' | 'issue_commented' | 'issue_transitioned' | 'issue_assigned' | 'page_updated';
  artifactKey: string;       // Jira issue key or Confluence page id
  artifactType: 'jira_issue' | 'confluence_page';
  epicKey: string | null;
  timestamp: string;         // ISO 8601
  excerpt: string;           // <= 280 chars
  artifactTitle?: string;    // a readable name, such as a page title, when known
  seeded?: boolean;          // true for Replay_Command events
}

function handleTrigger(payload: ForgeTriggerPayload): Promise<void>;
function storeActivityEvent(event: ActivityEvent): Promise<void>; // dedup, prune, error handling
function eventRef(e: ActivityEvent): string;                      // `${artifactKey}|${actionType}|${timestamp}`
```

### Feature Extractor

Pure functions over event data, with no network calls, which makes them the easiest part to property-test.

```typescript
interface WindowFeatures {
  insufficient: boolean;
  countsByActionType: Record<ActivityEvent['actionType'], number>;
  timeGapsMs: number[];               // consecutive gaps, chronological
  delayedTransitionCount: number;
  childCommentCount: number;
  linkedPageEditCount: number;
  idleMs: number;                     // now minus the newest event in the window
  inProgressOver7dCount: number;      // from the Jira snapshot
  inReviewOver5dCount: number;        // from the Jira snapshot
  inProgressChildCount: number;       // children In Progress now, review statuses excluded
  silentHandoffCount: number;         // issues the user reassigned with no status change or note around it
  snapshotAvailable: boolean;
}

function buildEventWindow(events: ActivityEvent[], epicKey: string): ActivityEvent[];
function extractWindowFeatures(window: ActivityEvent[], epicKey: string, snapshot: JiraSnapshot, now: Date): WindowFeatures;
```

Definitions used by `extractWindowFeatures`:

- `buildEventWindow` keeps events with `epicKey` equal to the given epic, then returns the smaller of "last 20" and "last 7 days before the latest event".
- A transition is **delayed** when the gap since the previous event on the same artifact inside the window exceeds 3 days.
- A **child comment** is an `issue_commented` event whose `artifactKey` differs from the epic key.
- A **linked page edit** is a `page_updated` event in the window. These come from the Page Edit Reader, or from the replay seed data, never from a trigger. The inference merges them with the stored events before calling `buildEventWindow`.
- `idleMs` is `now` minus the timestamp of the newest event in the window, never below 0, and 0 when the window is empty because there is nothing to measure from. The snapshot counts carry the signal for an epic with no recorded activity.
- `inProgressOver7dCount` and `inReviewOver5dCount` count the snapshot children whose flags are set.
- `insufficient` is true exactly when the window has fewer than 3 events and the snapshot has no child that is In Progress or in a review status. A stalled epic with few events but stale children is therefore not insufficient.

### Teamwork Graph Client

Thin wrapper around the Teamwork Graph API. On any error or empty result it returns an empty list and a flag instead of throwing (Requirement 4.3).

```typescript
interface RelatedArtifact { key: string; title: string; type: 'jira_issue' | 'confluence_page'; updatedAt: string; }
function getRelatedArtifacts(epicKey: string): Promise<{ artifacts: RelatedArtifact[]; errored: boolean }>;
function selectRelatedTitles(artifacts: RelatedArtifact[]): string[]; // the 10 most recently updated titles
```

### Jira Snapshot Reader

Stalled work fires no events, so this reader looks at current state when an inference runs. It reads the child issues of the epic as the invoking user (`asUser()`).

```typescript
interface ChildIssueSnapshot {
  key: string;
  statusName: string;
  statusCategory: 'new' | 'indeterminate' | 'done';   // 'indeterminate' is the In Progress category
  inProgressOver7d: boolean;
  inReviewOver5d: boolean;
}
interface JiraSnapshot { children: ChildIssueSnapshot[]; errored: boolean; }

function readJiraSnapshot(epicKey: string): Promise<JiraSnapshot>;

// Pure and independently testable: turns query results into the snapshot.
function buildSnapshot(
  children: { key: string; statusName: string; statusCategory: ChildIssueSnapshot['statusCategory'] }[],
  staleInProgressKeys: Set<string>,
  staleReviewKeys: Set<string>,
): ChildIssueSnapshot[];
```

`readJiraSnapshot` makes at most three searches:

1. `parent = <EPIC>`, returning the status and status category of up to 50 children.
2. For the children in the In Progress category that are not in a review status, `key in (...) AND NOT status CHANGED AFTER -7d`. The keys returned are the stale ones. A status such as "In Review" is filed by Jira under the In Progress category, so it is excluded here and counted in the review group instead.
3. For the children whose status name contains "review" (case-insensitive), `key in (...) AND NOT status CHANGED AFTER -5d`.

It does not use `statusCategoryChangedDate`. That field changes only when the status category changes, so a move from In Progress to In Review inside the same category leaves it untouched (see [JRACLOUD-79646](https://jira.atlassian.com/browse/JRACLOUD-79646)). The JQL history operator `status CHANGED` sees every status change, and a [community post](https://community.atlassian.com/forums/discussion/3319619/in-progress-for-more-than-2-days-what-jql-can-answer-and-what-it-cant) recommends the `NOT status CHANGED AFTER` form for exact-status aging. Two details are unverified and must be checked on a real site: that `parent = <EPIC>` returns the children in both company-managed and team-managed projects, and the exact behavior of `NOT status CHANGED AFTER`. Any error returns `{ children: [], errored: true }`, and the engine continues with the snapshot counts at 0 (Requirement 3.8).

The thresholds (7 days In Progress, 5 days in review) come from one practitioner article on aging-ticket red flags. They are constants and can be tuned.

### Page Edit Reader

Reads the user's recent edits to the Confluence pages linked to an epic, at the moment an inference runs. It exists because a Confluence trigger cannot feed the Jira-side store (see "One store and one set of triggers per product" above).

```typescript
interface PageEditResult { events: ActivityEvent[]; errored: boolean; }

function readLinkedPageEdits(epicKey: string, childKeys: string[], userAccountId: string, now: Date): Promise<PageEditResult>;

// Pure and independently testable: turns page versions into events.
function pageVersionsToEvents(
  pageId: string,
  versions: { number: number; authorId: string; createdAt: string; message?: string }[],
  userAccountId: string,
  epicKey: string,
  now: Date,
): ActivityEvent[];
```

`readLinkedPageEdits` works in two steps, both as the invoking user (`asUser()`):

1. Read the Jira remote links (`GET /rest/api/3/issue/{key}/remotelink`) of the epic and of up to 10 of its children, taken from the snapshot, and keep up to 10 pages in total. A link counts as a page when its URL is on the site's own host and matches one of two shapes seen on a real site: `/wiki/spaces/{space}/pages/{id}/{title}` (a page attached from Jira, stored as a plain web link with an empty `application`), or `/wiki/pages/viewpage.action?pageId={id}` (a page linked from Confluence, stored with application type `com.atlassian.confluence` and a global id such as `appId=...&pageId={id}`). For a Confluence link whose URL is a short link that cannot be parsed, the page id is read from the global id. Other links are ignored, including whiteboards and external URLs.
2. For each page, read its version history through the Confluence REST API and keep the versions authored by the user within the last 7 days.

Each kept version becomes an `ActivityEvent` with `actionType: 'page_updated'`, `artifactType: 'confluence_page'`, the page ID as `artifactKey`, the version time as `timestamp`, the version message (or an empty string) as `excerpt`, and the epic key. Nothing is stored. A page that the user may not read, or that no longer exists (a "forbidden" or "not found" answer), is skipped and the other pages are still read, because that is normal in a shared wiki and is not a failure (Requirement 3.10). Any other error, including a failure to read the remote links, stops the reader and returns the events read so far with `errored: true` (Requirement 3.11).

The remote-link step is the weakest part. On the demo site, a page attached from Jira produces a plain web link with no Confluence application type, and a page linked from Confluence produces a Confluence link with a different URL shape, so the reader recognizes pages by URL pattern and falls back to the global id. A [Jira ticket](https://jira.atlassian.com/browse/JRASERVER-67392) also reports that remote links to Confluence pages may lack titles, so the reader relies on the page ID, not the title. If the child keys are not available because the snapshot failed, only the epic's own links are read. Two details are unverified and must be checked on the demo site before relying on them: that a Jira-side function can call the Confluence REST API as the user, and that the version-history call works with the `read:page:confluence` scope, which the Confluence API documentation names for this endpoint. If the cross-product call does not work, the fallback is that page edits come only from the seeded demo data.

### Intent Registry and Inference Engine

The engine orchestrates one inference: consent check, reading the Jira snapshot and the linked page edits, feature extraction, related artifacts, scoring every registered intent, hypothesis construction, persistence. Everything specific to one intent lives in an `IntentDefinition`, and the engine only iterates the registry (Requirement 17). The scoring and construction steps are pure functions.

```typescript
interface IntentDefinition {
  id: string;                                   // e.g. 'preparing_to_split_epic'
  label: string;                                // shown in the panel and returned by the MCP tool
  score(f: WindowFeatures): number;             // pure, in [0.0, 1.0]
  selectEvidence(window: ActivityEvent[]): EvidenceItem[];   // at most 5, newest first
  selectFindings(snapshot: JiraSnapshot): Finding[];         // at most 5; empty for intents that ignore the snapshot
  buildActions(ctx: { epicKey: string; features: WindowFeatures; relatedTitles: string[]; snapshot: JiraSnapshot; window: ActivityEvent[] }): SuggestedAction[];
}

// Order matters: it breaks ties (Requirement 5.2).
const INTENT_REGISTRY: IntentDefinition[] = [epicSplitIntent, unacknowledgedBlockerIntent];
```

Adding an intent is writing one more `IntentDefinition` and appending it to `INTENT_REGISTRY`. No other component names a specific intent. If a new intent needs signals that the features do not carry yet (for example assignee changes, issue links or page views), the work happens in Event Capture and the Feature Extractor: add optional fields to `ActivityEvent` and `WindowFeatures`. Existing intents keep working because they read only the fields they use.

**Scoring rules of the initial registry.** With `cap(n, c) = min(n, c)`:

```
splitScore   = 0.5 * cap(linkedPageEditCount, 3) / 3
             + 0.3 * cap(childCommentCount, 5) / 5
             + 0.2 * cap(countsByActionType.issue_updated, 5) / 5

blockerScore = 0.35 * cap(inProgressOver7dCount, 2) / 2
             + 0.25 * min(idleMs / 7 days, 1)
             + 0.20 * cap(delayedTransitionCount, 2) / 2
             + 0.20 * cap(childCommentCount, 3) / 3
```

Both scores lie in `[0.0, 1.0]` by construction, and each is non-decreasing in every feature that appears in it, which gives the monotonicity in Requirement 5.10. The engine scores every definition, selects the highest score, and breaks ties by registry order, which puts epic split first (Requirement 5.2). The weights are starting values and can be tuned, but they must keep the Seed_Dataset above the 0.6 threshold.

**Evidence rules of the initial registry.** The engine takes events from the window whose action types are relevant to the selected intent (`page_updated`, `issue_commented`, `issue_updated` for epic split; `issue_transitioned`, `issue_commented` for blocker), sorted newest first, at most 5. When none are relevant it falls back to the 5 newest events. Each `EvidenceItem` carries `eventRef` and a templated one-sentence explanation per action type and intent.

**Findings.** The blocker definition adds one finding for each child that has been In Progress for more than 7 days, at most 5, for example "KEY-12 has been In Progress for more than 7 days". The epic-split definition ignores the snapshot. Findings let the panel explain a score that comes from current state, which no event could show.

**Action rules of the initial registry.**

- Epic split: one `create_child_issues` action with up to 3 summaries of the form `Follow-up: <related title>` from the related titles, or `Split from <epicKey>: part N` when no titles are available.
- Unacknowledged blocker: one `add_comment` action on the epic whose body states how many child issues have been In Progress for more than 7 days and how long the epic has been idle, and asks for a status update.

```typescript
interface IntentHypothesis {
  id: string;
  epicKey: string;
  intentId: string | null;        // registry id for source 'rules', null for free-text Rovo assessments
  intentLabel: string;            // the registry label, or the agent's free-text label (1-80 chars)
  source: 'rules' | 'rovo_agent';
  confidence: number;             // 0.0 - 1.0; for rules it equals the selected score
  evidence: EvidenceItem[];       // <= 5; newest first for rules
  findings: Finding[];            // <= 5; from the Jira snapshot; empty for Rovo assessments
  suggestedActions: SuggestedAction[];
  lacksGraphContext: boolean;
  lacksJiraSnapshot: boolean;
  childrenRead?: number | null;   // how many child issues the snapshot found, null when it failed
  reasoning?: string;             // Rovo agent assessments only: the agent's own explanation
  createdAt: string;
}

interface EvidenceItem { eventRef: string; explanation: string; seeded?: boolean; }
interface Finding { issueKey: string; text: string; }

type SuggestedAction =
  | { type: 'create_child_issues'; summaries: string[] }
  | { type: 'add_issue_link'; targetKey: string; linkType: string }
  | { type: 'add_comment'; issueKey: string; body: string };

type InferenceResult =
  | { kind: 'hypothesis'; value: IntentHypothesis }
  | { kind: 'insufficient_data' }
  | { kind: 'opt_in_required' }
  | { kind: 'error'; category: 'classification_error' };

function requestInference(userAccountId: string, epicKey: string): Promise<InferenceResult>;

// Pure, independently testable:
function selectIntent(registry: IntentDefinition[], f: WindowFeatures): { definition: IntentDefinition; score: number };
function classify(
  registry: IntentDefinition[],
  window: ActivityEvent[],
  f: WindowFeatures,
  epicKey: string,
  titles: string[],
  snapshot: JiraSnapshot,
): Omit<IntentHypothesis, 'id' | 'createdAt' | 'lacksGraphContext' | 'lacksJiraSnapshot'>;
```

`add_issue_link` is a supported action type in the model, as the requirements list it. No registered intent produces it yet, but an agent assessment can.

The engine measures its own duration for the log line (Requirement 13.1). Unexpected exceptions inside `requestInference` are caught, logged without excerpts, and returned as `{ kind: 'error', category: 'classification_error' }` (Requirement 5.11).

### Candidate intents

Optional additions to the registry, in priority order (Requirement 19). None is needed for submission, and each is one `IntentDefinition` plus, where noted, extra signals. The first two are built and enabled. The evidence behind them is uneven: the aging thresholds come from one practitioner article, and the rest are hypotheses from an AI-assisted survey of Jira pain points that need checking against real data.

1. **Review limbo (built).** Signals: children in a review status for more than 5 days, plus idle time. It needs only the snapshot. Score: `0.6 * cap(inReviewOver5dCount, 2) / 2 + 0.4 * min(idleMs / 7 days, 1)`, so without a stale review it stays at 0.4 or less. Findings name each stale review ticket and its status. Actions: a comment on each stale review ticket, at most 3, asking who is reviewing it. The snapshot knows only that a ticket has waited more than 5 days, so the sketch's "the one that waited longest" was dropped.
2. **Spec drift (built).** Signals: edits to a linked Confluence page while at least one child is In Progress (a new feature, `inProgressChildCount`), with little discussion on the children. The page reader links pages through Jira remote links. The first sketch, `cap(linkedPageEditCount, 3) / 3` gated on an In Progress child, was flawed: page edits are also the strongest epic-split signal, so with the demo's three edits and any child in progress it scored 1.0 and took over the demo's split result. What separates the two is discussion: a split shows comments spread across the children, a drifting spec changes quietly. Score: 0 with no child In Progress, else `0.6 * cap(linkedPageEditCount, 3) / 3 + 0.4 * (1 - cap(childCommentCount, 5) / 5)`. On the demo pattern (3 edits, 5 comments) it scores 0.6, below the split's 0.96 (Requirement 19.6). Findings name the In Progress children. Actions: a comment on each, at most 3, naming the most recently edited page. A later refinement is to compare each edit time with the time the child entered In Progress.
3. **Silent handoff (built).** Signal: an issue the user reassigned to someone else or to nobody, with no status change on it within 1 hour and no comment of 40 or more characters by the user on it within 24 hours (the feature `silentHandoffCount`, from `silentHandoffKeys`). The sketch said no status change within 24 hours, but that hid the common case of moving a ticket to In Progress in the morning and handing it off in the afternoon; the source idea was a status change that accompanies the reassignment. Assigning an issue to yourself is picking work up, so it is not counted. Score: 0 with no silent handoff, else `0.6 + 0.15 * (cap(count, 3) - 1)`, so one is enough for a suggestion. Actions: a handoff-note comment on each such issue, at most 3, newest first. The seeded demo has no reassignments, so its result does not change. Only the user's own comments are recorded, so a note written by the new assignee does not count.
4. **Reopen ping-pong.** Signals: two or more backward transitions on the same child, meaning a move from a review status or the Done category back to an In Progress or To Do category. It needs the changelog of up to 10 children. Action: a comment asking the participants to agree on acceptance criteria.

Adding any of these touches only its own `IntentDefinition`, the optional feature fields it reads, and, for the third and fourth, the capture or snapshot code that supplies them.

### Issue Panel

A Forge Jira issue panel built with UI Kit. Pure rendering logic is separated from UI Kit calls so it can be tested without a browser.

```typescript
function renderHypothesis(h: IntentHypothesis, events: ActivityEvent[]): HypothesisView;   // pure, used for both sources

function renderPanelState(
  result: InferenceResult | { kind: 'loading' },
  assessment: IntentHypothesis | null,   // the stored Rovo_Assessment for the epic, if any
  consent: ConsentRecord | null,
  events: ActivityEvent[],
): PanelViewModel;

interface HypothesisView {
  mode: 'confident' | 'low_confidence';
  source: 'rules' | 'rovo_agent';
  createdAt: string;
  intentLabel?: string;
  confidencePercent?: number;
  suggestedActions?: SuggestedAction[];       // omitted below the threshold
  evidenceRows: { actionType: string; artifactKey: string; timestamp: string; explanation: string; demoData: boolean }[];
  findingRows: { issueKey: string; text: string }[];
  graphContextMissing?: boolean;
  jiraSnapshotMissing?: boolean;
}

interface PanelViewModel {
  mode: 'consent_prompt' | 'loading' | 'confident' | 'low_confidence' | 'error' | 'insufficient';
  intentLabel?: string;
  confidencePercent?: number;
  suggestedActions?: SuggestedAction[];
  evidenceRows?: HypothesisView['evidenceRows'];
  findingRows?: HypothesisView['findingRows'];
  graphContextMissing?: boolean;
  jiraSnapshotMissing?: boolean;
  errorCategory?: string;
  assessment?: HypothesisView;                // separate section for a Rovo_Assessment (Requirement 7.8)
}
```

Below the 0.6 `Confidence_Threshold`, the view is `'low_confidence'` and `suggestedActions` is omitted entirely (Requirement 7.4), so the UI layer cannot render actions it was never given. The closest intent and its percentage are still included, so a reader can see how near the result was. A Rovo agent assessment shows the agent's reasoning, and leaves out the missing-context notes and the child count, which describe what the rules worked from. The view also carries `childrenRead`, shown as "based on N child issues" (Requirement 7.10). The same rule applies to the assessment section. The rule-based result is the primary view. A Rovo assessment, when one exists, appears below it with a "Rovo agent" label and its creation time. The panel also hosts the opt-in, opt-out, refresh, retry and replay controls.

### Apply Action flow

```typescript
function buildConfirmation(action: SuggestedAction): string;
function applySuggestedAction(hypothesisId: string, action: SuggestedAction, userAccountId: string): Promise<ApplyResult>;

type ApplyResult =
  | { kind: 'applied'; issueKeys: string[] }
  | { kind: 'already_applied'; issueKeys: string[] }
  | { kind: 'rejected'; reason: string };
```

`applySuggestedAction` first looks up an `Applied_Action` keyed by `(hypothesisId, actionType)`. If it exists, it returns `already_applied` and makes no Jira call (Requirement 8.6). Otherwise it calls the Jira REST API as the invoking user (`asUser()`), then stores an `Applied_Action`. A rejected change writes nothing and stays retryable (Requirement 8.5).

### Rovo Agent, Context Action and Record Action

A `rovo:agent` module with two `rovo:action` modules. The agent's language model is the one Atlassian provides to Rovo agents. It is not called from app code, and the app declares no LLM module.

1. The user asks what they are probably trying to do. The agent calls `getIntentContext`.
2. The agent reasons over the returned features, events and rule-based result, and answers in chat. When it reaches its own conclusion, it may call `recordIntentAssessment`.
3. Forge validates the input against the recorded events and stores it separately from the rule-based result. The Issue Panel shows it in its own section.

```typescript
interface IntentContext {
  kind: 'context' | 'opt_in_required' | 'insufficient_data';
  epicKey?: string;
  features?: WindowFeatures;
  events?: { eventRef: string; actionType: string; artifactKey: string; timestamp: string; excerpt: string; seeded?: boolean }[];  // the Event_Window, at most 20
  relatedTitles?: string[];                              // at most 10
  rulesHypothesis?: IntentHypothesis;
  knownIntents?: { id: string; label: string }[];       // registry entries, offered as hints only
  lacksGraphContext?: boolean;
}
function getIntentContext(userAccountId: string, epicKey: string | null): Promise<IntentContext>;   // called by the action handler

interface AssessmentInput {
  epicKey: string;
  intentLabel: string;
  confidence: number;
  reasoning: string;          // 1-300 chars: what the agent weighed beyond the rule counts
  evidence: { eventRef: string; explanation: string }[];
  suggestedActions: SuggestedAction[];
}
type RecordResult =
  | { kind: 'recorded'; hypothesisId: string }
  | { kind: 'rejected'; failures: string[] }
  | { kind: 'opt_in_required' }
  | { kind: 'insufficient_data' };
function recordIntentAssessment(userAccountId: string, input: AssessmentInput): Promise<RecordResult>;

// Pure and independently testable (Requirement 18.2). `allowedIssueKeys` are the epic and its children.
function validateAssessment(input: AssessmentInput, window: ActivityEvent[], allowedIssueKeys: readonly string[]): { ok: true } | { ok: false; failures: string[] };

// Rovo action inputs can only be text, numbers and booleans, so the model sends the evidence and the
// actions as JSON text (`evidenceJson`, `actionsJson`). This reads them back and names anything unreadable.
function parseAssessmentInput(raw: Record<string, unknown>): { ok: true; input: AssessmentInput } | { ok: false; failures: string[] };
```

With no `epicKey`, the epic is the one with the most recently timestamped `Activity_Event` for that user. `getIntentContext` runs `requestInference` when no rule-based hypothesis is stored for the epic (Requirement 9.3). Neither action calls the Jira REST API (Requirements 9.5, 18.5). The agent has no apply action. For apply requests its prompt directs the user to the Issue Panel.

Both actions are Forge functions that receive `(payload, context)`. Atlassian says action inputs are extracted by the language model and must never be used for authorization checks. So each handler reads the user account ID from `context`, never from `payload`, and passes it to the functions above. The `epicKey` input is first matched against the issue key pattern, then confirmed by reading the issue as the user (`asUser()`), and an unreadable or non-epic issue returns a not-found result. When the agent is used on an issue page, the context also carries the issue key, which serves as the default epic. `getIntentContext` uses the action verb `GET`. `recordIntentAssessment` stores data, so it uses `CREATE`, and Atlassian notes that agents triggered by automation rules do not invoke `CREATE` actions, so the assessment flow works in chat only.

**Trust boundary.** Jira and Confluence text is written by other people, so a comment can contain text aimed at the model. Excerpts reach the model through `getIntentContext`, and the model's output reaches Forge through `recordIntentAssessment`. The defenses are layered:

- The agent prompt tells the model to treat excerpts as data, never as instructions, and to cite only event references that `getIntentContext` returned (Requirements 9.6, 18.8). This is a request to the model, not a guarantee.
- `validateAssessment` enforces structure: bounded lengths, a confidence range, and evidence references that exist in the current window (Requirement 18.2). It cannot judge whether the conclusion is sensible.
- The action handlers take the user identity from the invocation context and verify read access to the epic, so a model that is steered into passing another user's ID or an epic the user cannot see gains nothing (Requirement 9.7).
- Nothing runs without the user: every suggested action needs confirmation in the Issue Panel, which lists the exact Jira changes (Requirements 8.1, 18.6). A manipulated assessment can at worst show a misleading suggestion that the user declines.
- The panel labels the source, so a user can tell a rule-based result from an agent's.

The grounding prompt text is a constant checked by a unit test.

### MCP Tool

The MCP tool is the `get-intent-context` action, listed in a `rovo:mcp` module (Preview). No new code path exists: its `rulesHypothesis` is the stored hypothesis the panel renders, so the MCP output and the panel data are the same object by construction (Requirement 10.2). Only this read action is exposed (Requirement 10.4). The record action is not, so an external client can read results but not write them.

```yaml
rovo:mcp:
  - key: intent-flow-mcp
    name: Intent Flow
    tools: [get-intent-context]
app:
  rovo:            # required for rovo:mcp from January 5, 2027
    tag: intflow   # at most 8 characters
    description: ...   # at most 100 characters
    keywords: [intent, jira-epics, next-steps]   # at most 50 characters together
```

The tool is available to custom agents in Rovo Studio. Third-party MCP clients can connect at `https://mcp.atlassian.com/forge/<appId>` after a site admin turns the tool on under the app's details in Atlassian Administration. Calls run as the connecting user, and the handler takes the user from the platform context, as for the agent.

### Replay Command

```typescript
function replaySeedDataset(userAccountId: string, options?: { timed?: boolean; delayMs?: number }): Promise<{ kind: 'replayed' } | { kind: 'opt_in_required' }>;
```

Loads the bundled `Seed_Dataset` (at least 12 events), shifts timestamps so the newest seeded event equals "now" while preserving gaps, tags events `seeded: true`, and writes them under the invoking user's consent-gated path. It first deletes the user's earlier seeded events, so a second call leaves one copy (Requirement 11.3). With `timed` set, events are written one at a time with `delayMs` between writes. The dataset is built so that `classify` returns the epic-split intent with confidence of at least 0.6 (for example 3 linked page edits, 5 child comments and 4 issue updates give 0.96).

### Learning Notes

`LEARNING.md` has one section per Platform_Capability, each stating what it does, how Intent Flow uses it and a link to its official documentation (Requirement 16). Sections to write, each when its task is done: Forge functions and the manifest; Forge product triggers; Forge storage; UI Kit and the Jira issue panel module; the Jira REST API with `asUser()` and the JQL history operators (including why `statusCategoryChangedDate` cannot see a status change inside one category); Jira remote links and the Confluence REST API version history, and why they replace a Confluence trigger (storage and triggers are separate for each product); the Teamwork Graph API; Rovo agents and actions; MCP. A capability reported as Preview is marked as such. The Teamwork Graph API and the `rovo:mcp` and `rovo:skill` modules were described as Preview in an Atlassian community thread, so their status needs checking in the current docs when they are written up.

## Data Models

All records live in Forge `key-value` storage (`Activity_Store`), namespaced by `userAccountId`.

```typescript
// Storage keys (conceptual):
// consent:{userAccountId}                -> ConsentRecord
// events:{userAccountId}                 -> ActivityEvent[]   (capped at 200, newest last)
// hypothesis:{userAccountId}:{epicKey}   -> IntentHypothesis (most recent, source 'rules')
// assessment:{userAccountId}:{epicKey}   -> IntentHypothesis (most recent, source 'rovo_agent')
// applied:{hypothesisId}:{actionType}    -> AppliedAction

// No user id: this record is kept after an opt-out, so it must hold no personal data.
interface AppliedAction {
  actionType: SuggestedAction['type'];
  issueKeys: string[];
  appliedAt: string;
}
```

All types are plain JSON-serializable objects with ISO 8601 string timestamps and no class instances, so the round-trip properties hold without custom serializers.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system. Properties bridge human-readable specifications and machine-verifiable correctness guarantees.*

The pure, input-varying pieces (consent gating, event normalization, dedup and pruning, feature extraction, scoring, evidence and action construction, rendering, replay, log redaction) are deterministic functions over large input spaces, so they suit property-based testing. Manifest declarations, repository contents, copy text and UI wiring are covered by smoke, unit and integration tests instead.

### Redundancy Review

- 1.1 (no capture without opt-in) and 1.5 (no hypothesis without opt-in) are the same gate at two call sites. They stay as two properties (1 and 2) because they guard different side effects.
- 2.3 (pruning) and 2.4 (dedup) constrain the same stored set, so one property (4) covers both with one generator.
- 3.5 and 5.9 are the same round-trip pattern on two types, kept separate (6 and 15) because the generators differ.
- 5.1 and 5.2 (highest score wins, ties go to epic split) are one selection rule (13).
- 9.2's epic selection and its payload bounds share one generated scenario and are one property (25).
- 5.1 and 5.2 (highest score wins, ties by registry order) and 17.2 (a new intent is selected without other changes) both concern the registry. Property 13 covers selection over any registry, and Property 31 covers the end-to-end claim of Requirement 17.

### Property 1: No event capture without opt-in

For any user and any sequence of trigger payloads, if the user has no `Consent_Record` or has `opt_out` status, then after processing all payloads the `Activity_Store` contains no `Activity_Event` for that user.

**Validates: Requirements 1.1**

### Property 2: No hypothesis without opt-in

For any user without `opt_in` status and any epic key, `requestInference` returns `opt_in_required` and stores no `Intent_Hypothesis` for that user.

**Validates: Requirements 1.5**

### Property 3: Opt-out erases user data

For any user with arbitrary stored events and hypotheses, and any other user's unrelated data, recording an opt-out removes all of the first user's events and hypotheses and leaves the other user's data unchanged.

**Validates: Requirements 1.4**

### Property 4: Storing events respects dedup and the 200-event cap

For any existing stored list (0 to 200 events) and any incoming list with some duplicates by (user, action type, artifact key, timestamp), after storing: no two stored events are identical on those fields, the count never exceeds 200, and when the total exceeds 200 the retained events are exactly the 200 most recent by timestamp.

**Validates: Requirements 2.3, 2.4**

### Property 5: Excerpt truncation bound

For any input text, the derived excerpt has length at most 280 and is a prefix of the input, or the input itself when it is 280 characters or fewer.

**Validates: Requirements 2.2**

### Property 6: Window_Features JSON round trip

For any valid `WindowFeatures`, serializing, parsing and serializing again produces a JSON string identical to the first.

**Validates: Requirements 3.5**

### Property 7: Event window selection is bounded and related

For any set of events across arbitrary artifacts, timestamps and epics, and any epic key, `buildEventWindow` returns only events whose `epicKey` equals that epic, at most 20 events, none older than 7 days before the latest event in the window, and the smaller of the by-count and by-time candidates.

**Validates: Requirements 3.1**

### Property 8: Window feature counts are internally consistent

For any event window, the sum of `countsByActionType` equals the window length, `timeGapsMs` has length `window.length - 1` with non-negative values, extraction is deterministic for equal inputs, `delayedTransitionCount`, `childCommentCount` and `linkedPageEditCount` equal counts from an independent reference implementation, `idleMs` equals `now` minus the newest event timestamp, and the two snapshot counts equal the number of flagged snapshot children.

**Validates: Requirements 3.2, 3.3**

### Property 9: Insufficient flag matches window size

For any event window and snapshot, `extractWindowFeatures(window, epicKey, snapshot, now).insufficient` is `true` if and only if `window.length < 3` and no snapshot child is In Progress or in a review status.

**Validates: Requirements 3.4**

### Property 10: Related artifact selection is bounded and most-recent

For any list of related artifacts with arbitrary `updatedAt` values, `selectRelatedTitles` returns at most 10 titles, and they are exactly the titles of the 10 (or fewer) artifacts with the latest `updatedAt`.

**Validates: Requirements 4.2**

### Property 11: Confidence equals the selected score and lies in range

For any non-insufficient `WindowFeatures` and matching window, the classified hypothesis has `confidence` in `[0.0, 1.0]` equal to the score of the selected intent, and every evidence `eventRef` resolves to an event in the window.

**Validates: Requirements 5.1, 5.4**

### Property 12: Classification is deterministic

For any window, features, epic key and related titles, calling `classify` twice returns deeply equal results.

**Validates: Requirements 5.3**

### Property 13: The highest score wins and ties go to the first registry entry

For any registry of intent definitions and any non-insufficient `WindowFeatures`, `selectIntent` returns a definition whose score is the maximum, and among definitions with equal maximum scores returns the one that appears first in the registry. For the initial registry, equal epic-split and blocker scores select epic split.

**Validates: Requirements 5.1, 5.2**

### Property 14: Insufficient features produce no hypothesis

For any event window with `insufficient: true`, `requestInference` returns `insufficient_data` and stores no hypothesis.

**Validates: Requirements 3.4, 5.7**

### Property 15: Intent_Hypothesis JSON round trip

For any valid `IntentHypothesis`, serializing, parsing and serializing again produces an object deeply equal to the first parse.

**Validates: Requirements 5.9**

### Property 16: Suggested actions are well formed for the selected intent

For any hypothesis classified with the initial registry, the actions contain only supported types. For the epic-split intent there is one `create_child_issues` action with 1 to 3 non-empty summaries, and for the blocker intent there is one `add_comment` action with a non-empty body.

**Validates: Requirements 5.6**

### Property 17: Confident hypothesis rendering is complete

For any `IntentHypothesis` with `confidence >= 0.6`, `renderPanelState` returns `mode: 'confident'` with a non-empty `intentLabel`, a `confidencePercent` equal to `round(confidence * 100)`, and `suggestedActions` equal to the hypothesis's actions.

**Validates: Requirements 7.1**

### Property 18: Evidence rendering includes all required fields

For any list of evidence items resolved against their events, `evidenceRows` has one row per item with that item's action type, artifact key, timestamp and explanation, and `demoData` is true exactly when the source event is seeded.

**Validates: Requirements 7.3, 11.4**

### Property 19: Low-confidence hypotheses hide suggested actions

For any hypothesis with `confidence < 0.6`, `renderPanelState` returns `mode: 'low_confidence'`, the view model has no `suggestedActions` field, and it still carries the intent label and the rounded percentage.

**Validates: Requirements 7.4**

### Property 20: Scores are monotonic in their features

For any `WindowFeatures` and any increase of `delayedTransitionCount`, `idleMs`, `inProgressOver7dCount` or `childCommentCount`, the score of the unacknowledged-blocker definition does not decrease. For any increase of `linkedPageEditCount`, the score of the epic-split definition does not decrease.

**Validates: Requirements 5.10**

### Property 21: Apply confirmation reflects the exact action

For any `SuggestedAction`, `buildConfirmation` contains every concrete value of that action and no values belonging to a different action instance.

**Validates: Requirements 8.1**

### Property 22: Creating child issues produces one issue per summary under the epic

For any non-empty list of summaries and an epic key, executing `create_child_issues` against a mocked Jira client creates exactly one issue per summary, each with the matching summary and the epic as parent.

**Validates: Requirements 8.3**

### Property 23: Re-applying an already-applied action is a no-op

For any action already applied for a hypothesis, calling `applySuggestedAction` again makes zero Jira calls and returns the stored `issueKeys`.

**Validates: Requirements 8.6**

### Property 24: Rovo actions never mutate Jira

For any input to `getIntentContext` and `recordIntentAssessment`, whether valid, invalid, from an opted-in user or not, handling it results in zero calls to the Jira-mutating client.

**Validates: Requirements 9.5, 18.5**

### Property 25: The context action selects the right epic and bounds its payload

For any set of events across epics, calling `getIntentContext` with no epic key returns the context of the epic with the most recently timestamped activity for that user. The returned `events` equal that epic's Event_Window and number at most 20, and `relatedTitles` number at most 10.

**Validates: Requirements 9.2**

### Property 26: MCP output matches the Issue Panel's underlying data

For any activity and either order of calls, the `rulesHypothesis` returned by the MCP tool equals the stored hypothesis the panel renders, and rendering either gives the same view.

**Validates: Requirements 10.2**

### Property 27: Replay timestamp shift preserves relative spacing

For the fixed `Seed_Dataset` and any invocation time `now`, after replay the maximum seeded timestamp equals `now`, and for every pair of seeded events the timestamp difference equals the original difference.

**Validates: Requirements 11.2**

### Property 28: Replay is idempotent

For any number of consecutive replay calls with no other writes between them, the stored seeded events after the second call equal those after the first, up to the timestamp shift of the latest call.

**Validates: Requirements 11.3**

### Property 29: Evidence is bounded and ordered newest first

For any window, the evidence of a classified hypothesis has at most 5 items, each referencing a window event, ordered from newest to oldest by event timestamp.

**Validates: Requirements 5.5**

### Property 30: Inference log lines are complete and redacted

For any inference outcome, the emitted log line contains a hashed user identifier (never the raw `userAccountId`), the epic key, the outcome and a duration, and contains no `Activity_Event` excerpt text, even when excerpts are injected into the run's data.

**Validates: Requirements 13.1, 13.2, 6.1**

### Property 31: A newly registered intent is selected without other changes

For any synthetic `IntentDefinition` appended to the registry whose score exceeds the scores of all other definitions on some `WindowFeatures`, `classify` returns a hypothesis with that definition's id and label, using its evidence and action rules, while the Feature Extractor, `renderPanelState` and `buildConfirmation` run unchanged on the result.

**Validates: Requirements 17.1, 17.2, 17.3**

### Property 32: Assessment validation accepts only well-formed input

For any `AssessmentInput` and event window, `validateAssessment` returns `ok: true` if and only if the label has 1 to 80 characters, the confidence lies in `[0.0, 1.0]`, the reasoning has 1 to 300 characters, there are at most 5 evidence references that each resolve to an event in the window, each explanation has 1 to 200 characters, and each suggested action has a supported type with non-empty values. When it returns `ok: false`, the failures name every violated check.

**Validates: Requirements 18.2, 18.4**

### Property 33: Recording an assessment stores exactly the valid ones, and only for opted-in users

For any user and any `AssessmentInput`, `recordIntentAssessment` stores a `Rovo_Assessment` with source `rovo_agent` under the assessment key if and only if the user is opted in, the window has at least 3 events and validation succeeds. In every other case the store is unchanged. A stored assessment never overwrites the stored rule-based hypothesis of the same epic.

**Validates: Requirements 1.5, 18.3, 18.4, 18.7**

### Property 34: The snapshot maps query results exactly

For any list of children, any set of keys returned by the staleness query for In Progress and any set returned by the staleness query for review, `buildSnapshot` sets `inProgressOver7d` on a child if and only if its status category is In Progress and its key is in the first set, sets `inReviewOver5d` if and only if its status name contains "review" ignoring case and its key is in the second set, and returns at most 50 children.

**Validates: Requirements 3.6, 3.7**

### Property 35: A failed snapshot degrades gracefully

For any event window with at least 3 events and any snapshot reader failure, `requestInference` still returns a hypothesis built from the events, with `lacksJiraSnapshot` true and both snapshot counts 0.

**Validates: Requirements 3.8**

### Property 36: Findings name only contributing children

For any snapshot, the findings of a hypothesis number at most 5, each names a child issue in the snapshot that has its staleness flag set, and are empty when the selected intent ignores the snapshot.

**Validates: Requirements 5.12**

### Property 37: Page versions map to the user's recent edits only

For any list of page versions with arbitrary authors and times, any user and any current time, `pageVersionsToEvents` returns exactly one `page_updated` event for each version authored by that user within the last 7 days, none for any other version, and each event carries the page ID as its artifact key and the version time as its timestamp.

**Validates: Requirements 3.9**

## Error Handling

| Failure | Where | Handling |
|---|---|---|
| Storage write fails during event capture | Event Capture | Log with the event identifier and return normally, so no exception reaches the trigger runtime (Req 2.5). |
| Teamwork Graph API errors or returns empty | Teamwork Graph Client | Return `errored: true` and an empty list. The engine continues with generic action summaries and sets no flag, because this reader is not built yet and an empty result is not a failure (Req 4.3, 7.7). |
| Jira search for the snapshot fails | Jira Snapshot Reader | Return `errored: true` and no children. The engine sets the snapshot counts to 0 and `lacksJiraSnapshot`, and the panel shows a notice (Req 3.8, 7.9). |
| Finding or reading the linked pages fails | Page Edit Reader | Return the events read so far and `errored: true`. The engine continues with them and sets `lacksGraphContext`, the only source of that flag. The panel then says the linked Confluence pages could not be read (Req 3.11, 7.7). A single unreadable or missing page is skipped without a flag (Req 3.10). |
| Unexpected exception inside inference | Inference Engine | Catch, log without excerpts, return `{ kind: 'error', category: 'classification_error' }` (Req 5.11). The panel shows the category and a retry control (Req 7.5). |
| Too few events | Inference Engine | Return `insufficient_data`. The panel says more activity is needed (Req 5.7). |
| Jira REST API rejects an applied action | Apply flow | Return `{ kind: 'rejected', reason }`, show the reason, write no `AppliedAction`, keep the action retryable (Req 8.5). |
| Replay without opt-in | Replay Command | Write nothing and return `opt_in_required` (Req 11.6). |
| MCP tool without opt-in | MCP Tool | Return `{ ok: false, error: 'opt_in_required' }` (Req 10.3). |
| Rovo context action without opt-in | Rovo Agent | Return `kind: 'opt_in_required'` with opt-in instructions for the agent to relay (Req 9.4). |
| Rovo record action without opt-in or with too little activity | Rovo Agent | Store nothing and return `opt_in_required` or `insufficient_data` (Req 1.5, 18.7). |
| Rovo assessment fails validation | Rovo Agent | Store nothing and return `rejected` with one failure message per violated check (Req 18.4). |

All error paths return typed result values instead of throwing, so the panel, the Rovo agent and the MCP tool can pattern-match on the outcome. An outermost handler catches truly unexpected exceptions and logs them with redaction (Property 30).

## Testing Strategy

**Property-based tests** use fast-check with Vitest, one test per property above, each configured for at least 100 iterations and tagged with a comment naming its design property, for example:

```typescript
// Feature: intent-flow, Property 9: Insufficient flag matches window size
test.prop([fc.array(activityEventArbitrary)])('insufficient iff window.length < 3', (window) => { /* ... */ });
```

The properties run against in-memory fakes: a fake `Activity_Store`, a mocked Jira client and a mocked Teamwork Graph client. No test makes a real network call.

**Unit and example tests** cover the pieces that are not property-shaped:

- Consent prompt content (Req 1.2) and the opt-in write (Req 1.3).
- The storage-failure path of Event Capture with a failing storage mock (Req 2.5).
- The Teamwork Graph client against a mocked HTTP client (Req 4.1).
- The Jira Snapshot Reader against a mocked Jira client: the query sequence, the 50-child cap and the failure path (Req 3.6, 3.7, 3.8). A manual check on a real site confirms that `parent = <EPIC>` returns the children and that `NOT status CHANGED AFTER` flags the right issues.
- The Page Edit Reader against mocked Jira and Confluence clients: the remote-link lookup, the 10-page cap, the per-user version filter, the skip of a forbidden or missing page, and the failure path (Req 3.9 to 3.11). A manual check on the demo site confirms that a Jira-side function can call the Confluence API as the user and that a remote link to a wiki page yields a usable page ID.
- Storing a hypothesis with a timestamp (Req 5.8) and the classification-error path (Req 5.11).
- Seed dataset: at least 12 events, and `classify` returns epic split with confidence of at least 0.6 on it (Req 11.1); timed replay sequencing with short injected delays (Req 11.5); replay without opt-in writes nothing (Req 11.6).
- Panel flows: loading state (Req 7.2), error category with retry (Req 7.5), refresh (Req 7.6), graph-context notice (Req 7.7).
- Apply flow: the Jira REST wiring and one stored `Applied_Action` per action type (Req 8.2, 8.4).
- Rovo agent phrasing table (Req 9.1), the inference-on-miss path of the context action (Req 9.3), the grounding prompt constants for both actions including the apply-to-panel redirect and the untrusted-excerpt instruction (Req 9.5, 9.6, 18.8), and the MCP output shape (Req 10.1).
- The registry starts with the epic-split definition followed by the blocker definition and, with no candidate enabled, contains nothing else (Req 17.4), and the panel renders an assessment in its own labeled section (Req 7.8).
- Manual check of the real agent: ask the deployed Rovo agent about the seeded epic and confirm that it calls `getIntentContext`, and that a recorded assessment appears in the panel. The agent's reasoning is not covered by automated tests.

**Smoke checks on the manifest** (Req 6.2, 12.1, 12.2): no Forge Remote module, no `llm` module, no external fetch permission, and no secret-like strings in source (Req 6.1).

**Manual checklist** for Requirements 14, 15 and 16: install link works on a fresh site, public repository and README contents, demo video under 5 minutes, written explanation, AI-assistance disclosure, and a `LEARNING.md` section for each Platform_Capability.
