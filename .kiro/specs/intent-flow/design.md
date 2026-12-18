# Design Document

## Overview

Intent Flow is a single Forge app that watches a user's recent Jira and Confluence actions on one epic, condenses them into a compact feature summary, and applies fixed scoring rules to decide what the user is implicitly trying to do: split the epic, or sit on an unacknowledged blocker. The result is an evidence-backed `Intent_Hypothesis` with suggested one-click Jira actions, surfaced through a Jira issue panel, a Rovo agent, and an MCP tool.

The project is built by one person in a few days, so the design narrows scope everywhere it can:

- **One loop.** Every component serves the epic-split / unacknowledged-blocker loop on Jira epics. No Bitbucket, no onboarding copilot.
- **Rules, not a model.** Inference is a pure function from `Window_Features` to a hypothesis. Nothing is trained and no external model is called. This costs nothing to run, is instant, and is deterministic, which also makes it easy to test and to explain.
- **Forge-only, no egress, no billing.** All logic runs in Forge functions with Forge storage. The manifest declares no external fetch permission, no Forge LLMs module and no Forge Remote. The Forge LLMs API has no free allowance and bills the developer, so it is deliberately not used.
- **The Rovo agent supplies the language.** The agent explains the stored result conversationally using the model Atlassian provides to Rovo agents. The agent is instructed to use only what the Rovo action returns.
- **Seeded demo.** A fresh install has no history, so a bundled `Seed_Dataset` and a `Replay_Command` populate the Issue Panel immediately, with a visible "Demo data" label.
- **Study notes.** `LEARNING.md` explains each Atlassian platform capability the app uses (Requirement 16).

Possible later upgrade, not part of this spec: an optional Forge LLM step that rewrites the intent label and action text. The pure scoring function would stay the source of truth.

The design maps onto the 16 requirements in `requirements.md`. Requirements 12, 14, 15 and 16 are mostly manifest, repository and process constraints, so they are checked by smoke tests and a checklist rather than modeled as components.

## Architecture

```mermaid
graph TB
    subgraph "Forge App: Intent Flow"
        Trig[Forge Triggers<br/>issue updated/commented/transitioned,<br/>page updated]
        EC[Event Capture]
        CM[Consent Manager]
        FE[Feature Extractor]
        TGC[Teamwork Graph Client]
        IE[Inference Engine<br/>Scoring Rules]
        Panel[Issue Panel<br/>Jira issue panel module]
        Rovo[Rovo Agent + Action]
        MCP[MCP Tool]
        Replay[Replay Command]
        Store[(Activity Store<br/>Forge storage)]
    end

    TWGraph[Teamwork Graph API]
    JiraREST[Jira REST API]

    Trig --> EC
    EC --> CM
    EC --> Store
    Panel --> IE
    Rovo --> IE
    MCP --> IE
    IE --> CM
    IE --> FE --> Store
    IE --> TGC --> TWGraph
    IE --> Store
    Panel -- "apply action" --> JiraREST
    Replay --> CM
    Replay --> Store
```

### Why Forge-only and rules-only

Forge functions, Forge storage and Forge product triggers cover every need: event capture, persistence, and the Atlassian API calls. An external model would add either a billed Forge LLMs call or an egress permission plus an API key, plus a second thing to secure. Rules give up open-ended labels, and in exchange the whole inference path runs inside the function in milliseconds, for free, with the same answer every time.

### Request flow for an inference

```mermaid
sequenceDiagram
    participant User
    participant Panel as Issue Panel
    participant IE as Inference Engine
    participant CM as Consent Manager
    participant FE as Feature Extractor
    participant TGC as Teamwork Graph Client
    participant Store as Activity Store

    User->>Panel: open epic
    Panel->>IE: requestInference(user, epicKey)
    IE->>CM: isOptedIn(user)
    alt not opted in
        IE-->>Panel: opt_in_required
    else opted in
        IE->>FE: buildWindowFeatures(user, epicKey)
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

`optOut` writes the opt-out record first, then deletes the user's `events:{userAccountId}` list and every `hypothesis:{userAccountId}:*` key, within 5 seconds. It touches no other user's keys. `Applied_Action` records stay, because they describe changes already made in Jira. The prompt text states the recorded action types, where data is stored, and that no data leaves the Atlassian platform.

### Event Capture

Subscribes to Forge product event triggers (`avi:jira:updated:issue`, `avi:jira:commented:issue`, `avi:jira:transitioned:issue`, `avi:confluence:updated:page`). For each trigger payload:

1. Ask the Consent Manager. If the user is not opted in, drop the event (Requirements 1.1, 2.1).
2. Normalize the payload into an `Activity_Event`: user account ID, action type, artifact key and type, `epicKey`, timestamp, and an excerpt truncated to 280 characters (Requirement 2.2).
3. Deduplicate on (user, action type, artifact key, timestamp) (Requirement 2.4).
4. Write to `Activity_Store`, then prune that user's events to the newest 200 (Requirement 2.3).
5. On storage failure, log the error with the event identifier and return normally (Requirement 2.5).

`epicKey` is the epic the artifact belongs to. For issue events it comes from the issue's parent or epic link in the payload. For Confluence pages it is resolved on a best-effort basis from links to the epic, and is `null` when it cannot be resolved. Events with `epicKey: null` do not enter any Event_Window. This is an assumption to check against the real trigger payloads during implementation.

```typescript
interface ActivityEvent {
  userAccountId: string;
  actionType: 'issue_updated' | 'issue_commented' | 'issue_transitioned' | 'page_updated';
  artifactKey: string;       // Jira issue key or Confluence page id
  artifactType: 'jira_issue' | 'confluence_page';
  epicKey: string | null;
  timestamp: string;         // ISO 8601
  excerpt: string;           // <= 280 chars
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
}

function buildEventWindow(events: ActivityEvent[], epicKey: string, now: Date): ActivityEvent[];
function extractWindowFeatures(window: ActivityEvent[], epicKey: string): WindowFeatures;
```

Definitions used by `extractWindowFeatures`:

- `buildEventWindow` keeps events with `epicKey` equal to the given epic, then returns the smaller of "last 20" and "last 7 days before the latest event".
- A transition is **delayed** when the gap since the previous event on the same artifact inside the window exceeds 3 days.
- A **child comment** is an `issue_commented` event whose `artifactKey` differs from the epic key.
- A **linked page edit** is a `page_updated` event in the window.
- `insufficient` is true exactly when the window has fewer than 3 events.

### Teamwork Graph Client

Thin wrapper around the Teamwork Graph API. On any error or empty result it returns an empty list and a flag instead of throwing (Requirement 4.3).

```typescript
interface RelatedArtifact { key: string; title: string; type: 'jira_issue' | 'confluence_page'; updatedAt: string; }
function getRelatedArtifacts(epicKey: string): Promise<{ artifacts: RelatedArtifact[]; errored: boolean }>;
function selectRelatedTitles(artifacts: RelatedArtifact[]): string[]; // the 10 most recently updated titles
```

### Inference Engine and Scoring Rules

The engine orchestrates one inference: consent check, feature extraction, related artifacts, scoring, hypothesis construction, persistence. The scoring and construction steps are pure functions.

**Scoring Rules.** With `cap(n, c) = min(n, c)` and `maxGapMs` the largest value in `timeGapsMs` (0 when empty):

```
splitScore   = 0.5 * cap(linkedPageEditCount, 3) / 3
             + 0.3 * cap(childCommentCount, 5) / 5
             + 0.2 * cap(countsByActionType.issue_updated, 5) / 5

blockerScore = 0.5 * cap(delayedTransitionCount, 2) / 2
             + 0.3 * cap(childCommentCount, 3) / 3
             + 0.2 * (maxGapMs >= 3 days ? 1 : 0)
```

Both scores lie in `[0.0, 1.0]` by construction, and each is non-decreasing in every feature that appears in it, which gives the monotonicity in Requirement 5.10. The selected intent is the higher score, with epic split winning ties (Requirement 5.2). The weights are starting values and can be tuned, but they must keep the Seed_Dataset above the 0.6 threshold.

**Evidence.** The engine takes events from the window whose action types are relevant to the selected intent (`page_updated`, `issue_commented`, `issue_updated` for epic split; `issue_transitioned`, `issue_commented` for blocker), sorted newest first, at most 5. When none are relevant it falls back to the 5 newest events. Each `EvidenceItem` carries `eventRef` and a templated one-sentence explanation per action type and intent.

**Actions.**

- Epic split: one `create_child_issues` action with up to 3 summaries of the form `Follow-up: <related title>` from the related titles, or `Split from <epicKey>: part N` when no titles are available.
- Unacknowledged blocker: one `add_comment` action on the epic whose body states how many transitions were delayed and asks for a status update.

```typescript
type IntentLabel = 'preparing_to_split_epic' | 'unacknowledged_blocker';

interface IntentHypothesis {
  id: string;
  epicKey: string;
  intentLabel: IntentLabel;
  confidence: number;             // 0.0 - 1.0, equals the selected score
  evidence: EvidenceItem[];       // <= 5, newest first
  suggestedActions: SuggestedAction[];
  lacksGraphContext: boolean;
  createdAt: string;
}

interface EvidenceItem { eventRef: string; explanation: string; seeded?: boolean; }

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
function scoreEpicSplit(f: WindowFeatures): number;
function scoreBlocker(f: WindowFeatures): number;
function selectIntent(f: WindowFeatures): { label: IntentLabel; score: number };
function buildEvidence(window: ActivityEvent[], label: IntentLabel): EvidenceItem[];
function buildActions(label: IntentLabel, epicKey: string, f: WindowFeatures, titles: string[]): SuggestedAction[];
function classify(window: ActivityEvent[], f: WindowFeatures, epicKey: string, titles: string[]): Omit<IntentHypothesis, 'id' | 'createdAt' | 'lacksGraphContext'>;
```

`add_issue_link` stays a supported action type in the model, as the requirements list it, but no scoring path produces it yet.

The engine measures its own duration for the log line (Requirement 13.1). Unexpected exceptions inside `requestInference` are caught, logged without excerpts, and returned as `{ kind: 'error', category: 'classification_error' }` (Requirement 5.11).

### Issue Panel

A Forge Jira issue panel built with UI Kit. Pure rendering logic is separated from UI Kit calls so it can be tested without a browser.

```typescript
function renderPanelState(result: InferenceResult | { kind: 'loading' }, consent: ConsentRecord | null, events: ActivityEvent[]): PanelViewModel;

interface PanelViewModel {
  mode: 'consent_prompt' | 'loading' | 'confident' | 'low_confidence' | 'error' | 'insufficient';
  intentLabel?: string;
  confidencePercent?: number;
  suggestedActions?: SuggestedAction[];
  evidenceRows?: { actionType: string; artifactKey: string; timestamp: string; explanation: string; demoData: boolean }[];
  graphContextMissing?: boolean;
  errorCategory?: string;
}
```

Below the 0.6 `Confidence_Threshold`, `mode` is `'low_confidence'` and `suggestedActions` is omitted from the view model entirely (Requirement 7.4), so the UI layer cannot render actions it was never given. The panel also hosts the opt-in, opt-out, refresh, retry and replay controls.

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

### Rovo Agent

A `rovo:agent` module whose prompt tells the Rovo model to answer only from the output of one `rovo:action`. The action calls the same stored-hypothesis lookup and `requestInference` as the panel. The agent module never calls the Jira REST API (Requirement 9.5); for apply requests the action returns a fixed redirect message.

```typescript
function answerIntentQuestion(userAccountId: string, epicKey: string | null): Promise<RovoAnswer>;

interface RovoAnswer {
  kind: 'answer' | 'opt_in_required' | 'redirect_to_panel';
  intentLabel?: string;
  confidencePercent?: number;
  topEvidence?: EvidenceItem[];   // at most 3
  suggestedActions?: SuggestedAction[];
}
```

With no `epicKey`, the epic is the one with the most recently timestamped `Activity_Event` for that user. The prompt wording that grounds the model (Requirement 9.6) is a constant checked by a unit test.

### MCP Tool

Exposes the same `IntentHypothesis` over MCP. No separate inference path exists, so the MCP output and the panel data are the same object by construction (Requirement 10.2).

```typescript
function mcpGetIntent(epicKey: string, userAccountId: string): Promise<{ ok: true; hypothesis: IntentHypothesis } | { ok: false; error: 'opt_in_required' }>;
```

### Replay Command

```typescript
function replaySeedDataset(userAccountId: string, options?: { timed?: boolean; delayMs?: number }): Promise<{ kind: 'replayed' } | { kind: 'opt_in_required' }>;
```

Loads the bundled `Seed_Dataset` (at least 12 events), shifts timestamps so the newest seeded event equals "now" while preserving gaps, tags events `seeded: true`, and writes them under the invoking user's consent-gated path. It first deletes the user's earlier seeded events, so a second call leaves one copy (Requirement 11.3). With `timed` set, events are written one at a time with `delayMs` between writes. The dataset is built so that `classify` returns the epic-split intent with confidence of at least 0.6 (for example 3 linked page edits, 5 child comments and 4 issue updates give 0.96).

### Learning Notes

`LEARNING.md` has one section per Platform_Capability, each stating what it does, how Intent Flow uses it and a link to its official documentation (Requirement 16). Sections to write, each when its task is done: Forge functions and the manifest; Forge product triggers; Forge storage; UI Kit and the Jira issue panel module; the Jira REST API with `asUser()`; the Teamwork Graph API; Rovo agents and actions; MCP. A capability reported as Preview is marked as such. The Teamwork Graph API and the `rovo:mcp` and `rovo:skill` modules were described as Preview in an Atlassian community thread, so their status needs checking in the current docs when they are written up.

## Data Models

All records live in Forge `key-value` storage (`Activity_Store`), namespaced by `userAccountId`.

```typescript
// Storage keys (conceptual):
// consent:{userAccountId}                -> ConsentRecord
// events:{userAccountId}                 -> ActivityEvent[]   (capped at 200, newest last)
// hypothesis:{userAccountId}:{epicKey}   -> IntentHypothesis (most recent)
// applied:{hypothesisId}:{actionType}    -> AppliedAction

interface AppliedAction {
  userAccountId: string;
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
- 9.2's "top 3 evidence" and "most recently active epic" share one generated scenario and are one property (25).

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

For any event window, the sum of `countsByActionType` equals the window length, `timeGapsMs` has length `window.length - 1` with non-negative values, extraction is deterministic for equal inputs, and `delayedTransitionCount`, `childCommentCount` and `linkedPageEditCount` equal counts from an independent reference implementation.

**Validates: Requirements 3.2, 3.3**

### Property 9: Insufficient flag matches window size

For any event window, `extractWindowFeatures(window).insufficient` is `true` if and only if `window.length < 3`.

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

### Property 13: The highest score wins and ties go to epic split

For any non-insufficient `WindowFeatures`, `selectIntent` returns the intent with the larger score, and returns `preparing_to_split_epic` when the two scores are equal.

**Validates: Requirements 5.1, 5.2**

### Property 14: Insufficient features produce no hypothesis

For any event window with `insufficient: true`, `requestInference` returns `insufficient_data` and stores no hypothesis.

**Validates: Requirements 3.4, 5.7**

### Property 15: Intent_Hypothesis JSON round trip

For any valid `IntentHypothesis`, serializing, parsing and serializing again produces an object deeply equal to the first parse.

**Validates: Requirements 5.9**

### Property 16: Suggested actions are well formed for the selected intent

For any classified hypothesis, the actions contain only supported types. For the epic-split intent there is one `create_child_issues` action with 1 to 3 non-empty summaries, and for the blocker intent there is one `add_comment` action with a non-empty body.

**Validates: Requirements 5.6**

### Property 17: Confident hypothesis rendering is complete

For any `IntentHypothesis` with `confidence >= 0.6`, `renderPanelState` returns `mode: 'confident'` with a non-empty `intentLabel`, a `confidencePercent` equal to `round(confidence * 100)`, and `suggestedActions` equal to the hypothesis's actions.

**Validates: Requirements 7.1**

### Property 18: Evidence rendering includes all required fields

For any list of evidence items resolved against their events, `evidenceRows` has one row per item with that item's action type, artifact key, timestamp and explanation, and `demoData` is true exactly when the source event is seeded.

**Validates: Requirements 7.3, 11.4**

### Property 19: Low-confidence hypotheses hide suggested actions

For any hypothesis with `confidence < 0.6`, `renderPanelState` returns `mode: 'low_confidence'` and the view model has no `suggestedActions` field.

**Validates: Requirements 7.4**

### Property 20: Scores are monotonic in their features

For any `WindowFeatures` and any increase of `delayedTransitionCount`, `scoreBlocker` does not decrease. For any increase of `linkedPageEditCount`, `scoreEpicSplit` does not decrease.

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

### Property 24: Rovo agent never mutates Jira

For any question to the Rovo agent, including apply-style requests, handling it results in zero calls to the Jira-mutating client, and apply-style requests receive a `redirect_to_panel` answer.

**Validates: Requirements 9.5**

### Property 25: Rovo agent selects the right epic and truncates evidence

For any set of stored hypotheses across epics with distinct activity timestamps, asking with no epic key returns the hypothesis for the epic with the most recently timestamped activity, and `topEvidence` contains at most 3 items, the first 3 of that hypothesis's evidence.

**Validates: Requirements 9.2**

### Property 26: MCP output matches the Issue Panel's underlying data

For any `IntentHypothesis`, the object returned by `mcpGetIntent` is structurally equal to the hypothesis given to `renderPanelState` for the confident view.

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

## Error Handling

| Failure | Where | Handling |
|---|---|---|
| Storage write fails during event capture | Event Capture | Log with the event identifier and return normally, so no exception reaches the trigger runtime (Req 2.5). |
| Teamwork Graph API errors or returns empty | Teamwork Graph Client | Return `errored: true` and an empty list. The engine continues with generic action summaries and sets `lacksGraphContext` (Req 4.3). |
| Unexpected exception inside inference | Inference Engine | Catch, log without excerpts, return `{ kind: 'error', category: 'classification_error' }` (Req 5.11). The panel shows the category and a retry control (Req 7.5). |
| Too few events | Inference Engine | Return `insufficient_data`. The panel says more activity is needed (Req 5.7). |
| Jira REST API rejects an applied action | Apply flow | Return `{ kind: 'rejected', reason }`, show the reason, write no `AppliedAction`, keep the action retryable (Req 8.5). |
| Replay without opt-in | Replay Command | Write nothing and return `opt_in_required` (Req 11.6). |
| MCP tool without opt-in | MCP Tool | Return `{ ok: false, error: 'opt_in_required' }` (Req 10.3). |
| Rovo agent without opt-in | Rovo Agent | Return an `opt_in_required` answer with opt-in instructions (Req 9.4). |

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
- Storing a hypothesis with a timestamp (Req 5.8) and the classification-error path (Req 5.11).
- Seed dataset: at least 12 events, and `classify` returns epic split with confidence of at least 0.6 on it (Req 11.1); timed replay sequencing with short injected delays (Req 11.5); replay without opt-in writes nothing (Req 11.6).
- Panel flows: loading state (Req 7.2), error category with retry (Req 7.5), refresh (Req 7.6), graph-context notice (Req 7.7).
- Apply flow: the Jira REST wiring and one stored `Applied_Action` per action type (Req 8.2, 8.4).
- Rovo agent phrasing table (Req 9.1), the inference-on-miss path (Req 9.3), the grounding prompt constant (Req 9.6), and the MCP output shape (Req 10.1).

**Smoke checks on the manifest** (Req 6.2, 12.1, 12.2): no Forge Remote module, no `llm` module, no external fetch permission, and no secret-like strings in source (Req 6.1).

**Manual checklist** for Requirements 14, 15 and 16: install link works on a fresh site, public repository and README contents, demo video under 5 minutes, written explanation, AI-assistance disclosure, and a `LEARNING.md` section for each Platform_Capability.
