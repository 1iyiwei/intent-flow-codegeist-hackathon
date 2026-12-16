# Design Document

## Overview

Intent Flow is a single Forge app that watches a user's recent Jira and Confluence actions on one epic, condenses them into a compact feature summary, and asks a Fireworks-hosted LLM to guess what the user is implicitly trying to do (splitting the epic, or sitting on an unacknowledged blocker). The guess comes back as a validated, evidence-backed `Intent_Hypothesis` with suggested one-click Jira actions, surfaced through a Jira issue panel, a Rovo agent, and an MCP tool.

The build window is 4-6 days, so the design deliberately narrows scope everywhere it can:

- **One loop.** Every component exists to serve the epic-split / unacknowledged-blocker loop on Jira epics. No Bitbucket, no onboarding copilot.
- **No training.** Inference is a single Fireworks chat-completions call over deterministic, rule-computed features. There is no model training or fine-tuning pipeline.
- **Forge-only backend.** All logic runs in Forge functions. The only outbound network call is Forge `fetch` to the Fireworks API domain, declared as an egress permission in the manifest. Forge Remote is not used anywhere.
- **Seeded demo.** Because a fresh install has no history, a bundled `Seed_Dataset` and a `Replay_Command` let the demo (and judges) see a populated Issue_Panel immediately, with a visible "Demo data" marker so it's never confused with real activity.

The design maps directly onto the 16 requirements in `requirements.md`; where a requirement is a process/documentation constraint (Requirements 14-16: submission deliverables, scope boundaries, Nexus-connected implementation) rather than runtime behavior, this design does not model it as code — it is satisfied by the repository contents, README and submission package described there, not by a component below.

## Architecture

Intent Flow runs entirely inside Forge's function runtime, backed by Forge storage. There is no separate backend service and no Forge Remote module.

```mermaid
graph TB
    subgraph "Forge App: Intent Flow"
        Trig[Forge Triggers<br/>issue updated/commented/transitioned,<br/>page updated]
        EC[Event Capture]
        FE[Feature Extractor]
        TGC[Teamwork Graph Client]
        IE[Inference Engine]
        Panel[Issue Panel<br/>Jira issue panel module]
        Rovo[Rovo Agent module]
        MCP[MCP Tool]
        Replay[Replay Command<br/>admin/dev action]

        Store[(Activity Store<br/>Forge storage)]
    end

    FWAPI[Fireworks API<br/>chat completions]
    TWGraph[Teamwork Graph API]
    JiraREST[Jira REST API]

    Trig --> EC --> Store
    Panel --> IE
    Rovo --> IE
    MCP --> IE
    IE --> FE
    FE --> Store
    IE --> TGC --> TWGraph
    IE -- "Forge fetch, declared egress" --> FWAPI
    IE --> Store
    Panel -- "apply action" --> JiraREST
    Replay --> Store
    Panel -. reads consent .-> Store
```

### Why Forge-only

Forge functions, Forge storage and Forge `fetch` cover every need here: event triggers (Jira/Confluence product triggers), persistence (`Activity_Store`), and one external call (Fireworks). Introducing Forge Remote would add a second deployable, its own auth and egress story, and review overhead — none of which this 4-6 day build can afford, and none of which the requirements call for (Requirement 6.4 explicitly forbids it).

### Request flow for an inference

```mermaid
sequenceDiagram
    participant User
    participant Panel as Issue Panel
    participant IE as Inference Engine
    participant FE as Feature Extractor
    participant TGC as Teamwork Graph Client
    participant Store as Activity Store
    participant FW as Fireworks API

    User->>Panel: open epic
    Panel->>IE: requestInference(user, epicKey)
    IE->>Store: check Consent_Record
    alt not opted in
        IE-->>Panel: error: opt-in required
    else opted in
        IE->>FE: buildWindowFeatures(user, epicKey)
        FE->>Store: read Activity_Events
        FE-->>IE: Window_Features (or insufficient)
        alt insufficient
            IE-->>Panel: result: more activity needed
        else sufficient
            IE->>TGC: getRelatedArtifacts(epicKey)
            TGC-->>IE: related titles (or error -> flagged)
            IE->>FW: fetch chat completion (features, evidence, titles)
            FW-->>IE: JSON response
            IE->>IE: validate response
            alt invalid
                IE->>FW: retry once
                FW-->>IE: JSON response
                IE->>IE: validate again
            end
            IE->>Store: store Intent_Hypothesis
            IE-->>Panel: Intent_Hypothesis or error result
        end
    end
    Panel-->>User: render hypothesis / error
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
```

`optOut` writes the opt-out record first, then deletes the user's `events:{userAccountId}` list and every `hypothesis:{userAccountId}:*` key, and finishes within 5 seconds (Requirement 1.4). It touches no other user's keys. `Applied_Action` records are not deleted, because they describe changes already made in Jira and are keyed by hypothesis, not by user data. The consent prompt text (Requirement 1.2) is a constant in this module, so a change of runtime inference provider changes one string.

### Event Capture

Subscribes to Forge product event triggers (`avi:jira:updated:issue`, `avi:jira:commented:issue`, `avi:jira:transitioned:issue`, `avi:confluence:updated:page`). For each trigger payload:

1. Resolve the acting user's `Consent_Record`. If absent or opt-out, drop the event (Requirement 1.1, 1.5).
2. Normalize the payload into an `Activity_Event` (user account ID, action type, artifact key, artifact type, timestamp, excerpt truncated to 280 chars — Requirement 2.2).
3. Deduplicate: if an `Activity_Event` with the same (user, action type, artifact key, timestamp) already exists, skip the write (Requirement 2.4).
4. Write to `Activity_Store`, then prune that user's events to the most recent 200 (Requirement 2.3).
5. On storage failure, log the error with the event identifier and return normally — the trigger handler never throws (Requirement 2.5).

Interface (TypeScript, Forge function module):

```typescript
interface ActivityEvent {
  userAccountId: string;
  actionType: 'issue_updated' | 'issue_commented' | 'issue_transitioned' | 'page_updated';
  artifactKey: string;       // e.g. Jira issue key or Confluence page id
  artifactType: 'jira_issue' | 'confluence_page';
  timestamp: string;         // ISO 8601
  excerpt: string;           // <= 280 chars
  seeded?: boolean;          // true for Replay_Command-written events
}

function handleTrigger(payload: ForgeTriggerPayload): Promise<void>;
function storeActivityEvent(event: ActivityEvent): Promise<void>; // dedup + prune + error handling
```

### Feature Extractor

Pure functions over `Activity_Store` data (no network calls), so they are the easiest component to property-test.

```typescript
interface WindowFeatures {
  insufficient: boolean;
  countsByActionType: Record<ActivityEvent['actionType'], number>;
  timeGapsMs: number[];               // consecutive event gaps, chronological
  delayedTransitionCount: number;     // transitions delayed > 3 days
  childCommentCount: number;
  linkedPageEditCount: number;
}

function buildEventWindow(events: ActivityEvent[], epicKey: string, now: Date): ActivityEvent[];
// last 20 events or last 7 days, whichever yields fewer; related to epic or its children

function extractWindowFeatures(window: ActivityEvent[]): WindowFeatures;
// insufficient = true iff window.length < 3
```

### Teamwork Graph Client

Thin wrapper around the Teamwork Graph API. On any error or empty result, returns an empty list and a flag rather than throwing, so `Inference Engine` can continue degraded (Requirement 4.3).

```typescript
interface RelatedArtifact {
  key: string;
  title: string;
  type: 'jira_issue' | 'confluence_page';
  updatedAt: string;
}

function getRelatedArtifacts(epicKey: string): Promise<{ artifacts: RelatedArtifact[]; errored: boolean }>;
```

`Inference Engine` takes the 10 most recently updated of `artifacts` (Requirement 4.2).

### Inference Engine

Orchestrates one inference: consent check → feature extraction → related artifacts → Fireworks call → validation (+ one retry) → persistence.

```typescript
interface IntentHypothesis {
  intentLabel: string;
  confidence: number;             // 0.0 - 1.0
  evidence: EvidenceItem[];
  suggestedActions: SuggestedAction[];
  fireworksCallDurationMs: number;
  totalInferenceDurationMs: number;
  lacksGraphContext: boolean;
  createdAt: string;
}

interface EvidenceItem {
  activityEventRef: string;  // identifies an event in the window
  explanation: string;
  seeded?: boolean;
}

type SuggestedAction =
  | { type: 'create_child_issues'; summaries: string[] }
  | { type: 'add_issue_link'; targetKey: string; linkType: string }
  | { type: 'add_comment'; issueKey: string; body: string };

type InferenceResult =
  | { kind: 'hypothesis'; value: IntentHypothesis }
  | { kind: 'insufficient_data' }
  | { kind: 'opt_in_required' }
  | { kind: 'error'; category: 'timeout' | 'rate_limit' | 'server_error' | 'validation_failed' };

function requestInference(userAccountId: string, epicKey: string): Promise<InferenceResult>;

// Pure, independently testable pieces:
function buildPrompt(features: WindowFeatures, evidenceCandidates: EvidenceItem[], relatedTitles: string[]): PromptPayload;
function truncateToTokenBudget(evidenceCandidates: EvidenceItem[], budget: number): EvidenceItem[]; // drop oldest first
function validateFireworksResponse(raw: unknown, window: ActivityEvent[]): IntentHypothesis | null;
function categorizeFailure(status: number | 'timeout' | 'network_error'): 'timeout' | 'rate_limit' | 'server_error';
```

The model call goes through a small provider seam so the rest of the engine does not depend on how the model is reached:

```typescript
interface InferenceProvider {
  complete(prompt: PromptPayload, opts: { timeoutMs: number }): Promise<ProviderOutcome>;
}

type ProviderOutcome =
  | { ok: true; body: unknown; durationMs: number }
  | { ok: false; failure: 'timeout' | 'network_error' | number };   // number = HTTP status
```

`FireworksProvider` is the only implementation the requirements call for. A `RecordedProvider` that replays saved model outputs is a fallback for the demo if Runtime_Inference turns out to cost money. It is not enabled by default, and a response it serves must be labeled as recorded in the panel, so its latency figure is never presented as a live Fireworks measurement. Adopting any provider other than Fireworks requires a requirements change first (Requirements 5, 6, 12).

Fireworks is called through Forge `fetch` with a 5 second timeout (Requirement 5.5). The request is a single chat-completions call asking for a structured JSON response (`response_format: json_schema` or equivalent). `validateFireworksResponse` checks: confidence in `[0.0, 1.0]`, every evidence item's `activityEventRef` resolves to an event in the window passed in, and every suggested action's `type` is one of the three supported types. On failure, the engine retries exactly once; if the retry also fails validation, it returns `{ kind: 'error', category: 'validation_failed' }`.

Requirement 5.4 requires an error result when the retry also fails validation, without assigning it to one of the three named failure categories from 5.5 (timeout, rate limit, server error). The design adds `validation_failed` as a fourth category value so the Issue_Panel still has a concrete string to render, consistent with Requirement 7.6 ("display the failure category").

### Issue Panel

Forge Jira issue panel (custom UI / UI Kit). Pure rendering logic is isolated from Forge UI Kit calls so it can be property-tested without a browser:

```typescript
function renderPanelState(hypothesisOrResult: InferenceResult, consent: ConsentRecord | null): PanelViewModel;

interface PanelViewModel {
  mode: 'consent_prompt' | 'loading' | 'confident' | 'low_confidence' | 'error';
  intentLabel?: string;
  confidencePercent?: number;
  suggestedActions?: SuggestedAction[];
  evidenceRows?: { actionType: string; artifactKey: string; timestamp: string; explanation: string; demoData: boolean }[];
  latency?: { fireworksMs: number; totalMs: number; withinBudget: boolean };
  graphContextMissing?: boolean;
  errorCategory?: string;
}
```

`withinBudget` is `totalMs <= 1500` (the `Latency_Budget`, Requirement 7.4, 12.3). Below `Confidence_Threshold` (0.6), `mode` is `'low_confidence'` and `suggestedActions` is omitted from the view model entirely (Requirement 7.5) — the UI layer cannot accidentally render actions it was never given.

### Apply Action flow

```typescript
function buildConfirmation(action: SuggestedAction): string; // exact Jira changes, human-readable
function applySuggestedAction(hypothesisId: string, action: SuggestedAction, userAccountId: string): Promise<ApplyResult>;

type ApplyResult =
  | { kind: 'applied'; issueKeys: string[] }
  | { kind: 'already_applied'; issueKeys: string[] }   // Requirement 8.6
  | { kind: 'rejected'; reason: string };               // Requirement 8.5
```

`applySuggestedAction` first checks for an existing `Applied_Action` keyed by `(hypothesisId, actionType)`; if found, it returns `already_applied` and makes no Jira REST call (Requirement 8.6). Otherwise it calls the Jira REST API using the invoking user's Forge-provided auth context (`asUser()`), then stores an `Applied_Action` record.

### Rovo Agent

A Rovo agent action backed by `requestInference` / stored hypothesis lookup. The agent module itself never calls the Jira REST API (Requirement 9.5) — it only reads hypotheses and, for apply requests, returns a fixed redirect message.

```typescript
function answerIntentQuestion(userAccountId: string, epicKey: string | null): Promise<RovoAnswer>;

interface RovoAnswer {
  kind: 'answer' | 'opt_in_required' | 'redirect_to_panel';
  intentLabel?: string;
  confidencePercent?: number;
  topEvidence?: EvidenceItem[];  // at most 3
  suggestedActions?: SuggestedAction[];
}
```

When no `epicKey` is given, the epic selected is the one with the most recently timestamped `Activity_Event` for that user.

### MCP Tool

Exposes the same `IntentHypothesis` shape over MCP, reusing `requestInference` / stored lookups. No separate inference path exists — the MCP tool and Issue_Panel both read from the same `Inference Engine` output, which is what makes Requirement 10.2 ("same structure") true by construction rather than by a sync step.

```typescript
function mcpGetIntent(epicKey: string, userAccountId: string): Promise<{ ok: true; hypothesis: IntentHypothesis } | { ok: false; error: 'opt_in_required' }>;
```

### Replay Command

```typescript
function replaySeedDataset(userAccountId: string, options?: { timed?: boolean; delayMs?: number }): Promise<void>;
```

Loads the bundled `Seed_Dataset` (>= 12 events), shifts timestamps so the newest seeded event's timestamp equals "now" at invocation (preserving relative gaps), tags each written event `seeded: true`, and writes under the invoking user's consent-gated path. Before writing, it deletes any previously-seeded events for that user so a second invocation leaves exactly one copy (Requirement 11.3). When `options.timed` is set, events are written one at a time with `delayMs` between writes instead of in one batch.

## Data Models

All records live in Forge `key-value` storage (`Activity_Store`), namespaced by `userAccountId`.

```typescript
// Storage keys (conceptual):
// consent:{userAccountId}                -> ConsentRecord   (defined under Consent Manager)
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

`ActivityEvent`, `WindowFeatures`, `IntentHypothesis`, `EvidenceItem`, `SuggestedAction` are as defined above under Components. All of these are plain JSON-serializable objects — no class instances, no `Date` objects (timestamps are ISO 8601 strings) — specifically so the round-trip properties in the next section hold without custom (de)serializers.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The pure, input-varying pieces of Intent Flow (consent gating, event normalization/dedup/pruning, feature extraction, response validation, prompt truncation, panel/confirmation rendering, replay idempotence, log redaction) are well suited to property-based testing: they are deterministic functions over a large input space. Requirements that are infrastructure wiring, static configuration, or one-off UI copy (manifest declarations, env var usage, consent prompt text, specific component interaction flows) are covered by unit/integration tests instead, per the Testing Strategy below.

### Redundancy Review

Before finalizing, redundant candidate properties were merged:

- 1.1 ("no event stored without opt-in") and 1.5 ("no data sent to Fireworks without opt-in") are two instances of the same gating rule applied at two call sites (storage write, Fireworks call). Kept as two properties (Property 1, Property 2) because they guard different side effects, but stated with parallel, minimal wording.
- 2.4 (dedup) and 2.3 (pruning to 200) both constrain the *set* of stored events after a write; combined into one property about storing a batch of events (Property 4) rather than two separate ones, since both are facts about the same `storeActivityEvent`/pruning pipeline and a single generator (a list of events, some duplicated, possibly exceeding 200) exercises both.
- 7.4 (latency display vs budget) and 12.3 (panel displays both durations) describe the same rendering function (`renderPanelState`'s `latency` field); merged into Property 20.
- 5.9 (Intent_Hypothesis round trip) and 3.5 (Window_Features round trip) are the same round-trip pattern applied to two types; kept separate (Properties 6, 15) since they validate different requirements clauses and different generators, but use the same test shape.
- 9.2's "top 3 evidence" and "most recently active epic" are two independent selection rules bundled in one acceptance criterion; kept as one property (Property 25) since both are exercised by the same generated scenario (multiple hypotheses across epics) and splitting them would duplicate the generator without adding coverage.

### Property 1: No event capture without opt-in

For any user and any sequence of trigger payloads for that user, if the user has no `Consent_Record` or has `opt_out` status, then after processing all payloads, `Activity_Store` contains no `Activity_Event` for that user.

**Validates: Requirements 1.1**

### Property 2: No Fireworks call without opt-in

For any user without `opt_in` status and any epic key, calling `requestInference` results in zero calls to the Fireworks fetch mock and returns `opt_in_required`.

**Validates: Requirements 1.5**

### Property 3: Opt-out erases user data

For any user with arbitrary stored `Activity_Event`s and `Intent_Hypothesis`es, and any other user's unrelated stored data, recording an opt-out `Consent_Record` for the first user removes all of that user's events and hypotheses while leaving the other user's data unchanged.

**Validates: Requirements 1.4**

### Property 4: Storing events respects dedup and the 200-event cap

For any existing list of stored `Activity_Event`s (0 to 200 items) and any list of incoming trigger-derived events (some of which duplicate existing events by user/action type/artifact key/timestamp), after storing all incoming events: no two stored events for the user are identical on (user, action type, artifact key, timestamp), the stored count never exceeds 200, and when the pre-store count plus genuinely-new incoming events exceeds 200, the retained events are exactly the 200 most recent by timestamp.

**Validates: Requirements 2.3, 2.4**

### Property 5: Excerpt truncation bound

For any input text of any length, the `Activity_Event` excerpt derived from it has length at most 280 characters and equals a prefix of the input (or the input itself if already <= 280).

**Validates: Requirements 2.2**

### Property 6: Window_Features JSON round trip

For any valid `WindowFeatures` value, `JSON.parse(JSON.stringify(x))` serialized again produces a JSON string identical to the first serialization.

**Validates: Requirements 3.5**

### Property 7: Event window selection is bounded and related

For any set of `Activity_Event`s for a user spanning arbitrary artifacts and timestamps, and any epic key, `buildEventWindow` returns only events related to that epic or its child issues, contains at most 20 events, contains no event older than 7 days before the latest event in the window, and returns the smaller of the two candidate windows (by-count vs by-time) when they differ.

**Validates: Requirements 3.1**

### Property 8: Window feature counts are internally consistent

For any event window, the sum of `countsByActionType` values equals the window length, `timeGapsMs` has length `window.length - 1` and each gap is non-negative, and `delayedTransitionCount`, `childCommentCount`, and `linkedPageEditCount` each equal an independently computed count over the same window (a reference/model implementation).

**Validates: Requirements 3.2, 3.3**

### Property 9: Insufficient flag matches window size

For any event window, `extractWindowFeatures(window).insufficient` is `true` if and only if `window.length < 3`.

**Validates: Requirements 3.4**

### Property 10: Related artifact selection is bounded and most-recent

For any list of related artifacts with arbitrary `updatedAt` timestamps, the titles included in the prompt are at most 10, and are exactly the 10 (or fewer) artifacts with the latest `updatedAt` values among the input.

**Validates: Requirements 4.2**

### Property 11: Fireworks response validation accepts only well-formed hypotheses

For any generated response object and the event window it is validated against, `validateFireworksResponse` returns a non-null `IntentHypothesis` if and only if the confidence is within `[0.0, 1.0]`, every evidence item's reference resolves to an event in that window, and every suggested action's type is one of the three supported types; for responses violating any one of these, it returns `null`.

**Validates: Requirements 5.3**

### Property 12: Invalid response triggers exactly one retry

For any sequence of up to two Fireworks responses (valid or invalid) returned by a mocked fetch, `requestInference` calls Fireworks at most twice, uses the first valid response it receives, and returns an error result with category `validation_failed` only when both responses are invalid.

**Validates: Requirements 5.4**

### Property 13: Failure categorization is total and stable

For any fetch outcome drawn from `{timeout, rate-limit status, 5xx status, other non-2xx status}`, `categorizeFailure` returns exactly one of `timeout`, `rate_limit`, `server_error`, and returns the same category for the same input on repeated calls.

**Validates: Requirements 5.5**

### Property 14: Insufficient features never call Fireworks

For any event window with `insufficient: true`, `requestInference` returns `insufficient_data` and the Fireworks fetch mock is never called.

**Validates: Requirements 3.4, 5.7**

### Property 15: Intent_Hypothesis JSON round trip

For any valid `IntentHypothesis` value, serializing to JSON then parsing then serializing again produces an equivalent object (deep-equal to the first parse).

**Validates: Requirements 5.9**

### Property 16: API key never appears in observable output

For any inference run (using a known fake API key value injected into config) that produces a log line, a storage write, or a UI-facing response object, the fake key string does not appear as a substring of any of those outputs.

**Validates: Requirements 6.3**

### Property 17: Confident hypothesis rendering is complete

For any `IntentHypothesis` with `confidence >= 0.6`, `renderPanelState` produces a view model with `mode: 'confident'`, a non-empty `intentLabel`, a `confidencePercent` equal to `round(confidence * 100)`, and `suggestedActions` equal to the hypothesis's actions.

**Validates: Requirements 7.1**

### Property 18: Evidence rendering includes all required fields

For any list of `EvidenceItem`s (resolved against their source events), the rendered `evidenceRows` contains one row per item, and each row includes that item's action type, artifact key, timestamp and explanation, with `demoData` true exactly when the source event is `seeded`.

**Validates: Requirements 7.3, 11.4**

### Property 19: Low-confidence hypotheses hide suggested actions

For any `IntentHypothesis` with `confidence < 0.6`, `renderPanelState` produces `mode: 'low_confidence'` and the view model contains no `suggestedActions` field.

**Validates: Requirements 7.5**

### Property 20: Latency rendering reflects the budget

For any pair of non-negative `(fireworksMs, totalMs)` durations, `renderPanelState`'s `latency.withinBudget` is `true` if and only if `totalMs <= 1500`, and both duration values appear unchanged in the rendered `latency` object.

**Validates: Requirements 7.4, 12.3**

### Property 21: Apply confirmation reflects the exact action

For any `SuggestedAction`, `buildConfirmation` produces text that contains every concrete value of that action (e.g. all proposed child-issue summaries for `create_child_issues`, the target key and link type for `add_issue_link`, the issue key and body for `add_comment`), and no values belonging to a different action instance.

**Validates: Requirements 8.1**

### Property 22: Creating child issues produces one issue per summary under the epic

For any non-empty list of proposed summaries and an epic key, executing a `create_child_issues` action against a mocked Jira client results in exactly one created issue per summary, each with a matching summary and the given epic as parent.

**Validates: Requirements 8.3**

### Property 23: Re-applying an already-applied action is a no-op

For any `SuggestedAction` that has already been applied for a given hypothesis (an `AppliedAction` record exists), calling `applySuggestedAction` again for the same hypothesis and action makes zero additional Jira REST calls and returns the previously stored `issueKeys`.

**Validates: Requirements 8.6**

### Property 24: Rovo agent never mutates Jira

For any user question directed at the Rovo agent, including apply-style requests ("apply this", "do it"), handling that question results in zero calls to the Jira-mutating client, and apply-style requests receive a `redirect_to_panel` answer.

**Validates: Requirements 9.5**

### Property 25: Rovo agent selects the right epic and truncates evidence

For any set of stored hypotheses across multiple epics for a user with distinct `createdAt`/activity timestamps, asking the agent with no epic key returns the hypothesis for the epic with the most recently timestamped activity, and `topEvidence` contains at most 3 items, which are the 3 most relevant (first 3) evidence items of the selected hypothesis.

**Validates: Requirements 9.2**

### Property 26: MCP output matches the Issue Panel's underlying data

For any `IntentHypothesis`, the object returned by `mcpGetIntent` is structurally equal to the `IntentHypothesis` that `renderPanelState` was given to produce the panel's confident-mode view.

**Validates: Requirements 10.2**

### Property 27: Replay timestamp shift preserves relative spacing

For any fixed `Seed_Dataset` and any invocation time `now`, after `replaySeedDataset`, the maximum timestamp among seeded events equals `now`, and for every pair of seeded events, the difference between their shifted timestamps equals the difference between their original seed timestamps.

**Validates: Requirements 11.2**

### Property 28: Replay is idempotent

For any invocation time and any number of consecutive `replaySeedDataset` calls (with no other writes in between), the set of seeded events stored after the second call equals the set stored after the first call (same count, same content up to the timestamp shift from the latest call).

**Validates: Requirements 11.3**

### Property 29: Prompt truncation respects the token budget and drops oldest first

For any list of evidence candidates with assigned token sizes and ages, and any token budget, `truncateToTokenBudget` returns a subset whose total token size is at most the budget, and whenever an item is dropped, every item older than it is also dropped (oldest-first).

**Validates: Requirements 12.5**

### Property 30: Inference log lines are structurally complete and redacted

For any inference outcome (success or any error category) for a user and epic, the emitted log line contains a hashed user identifier (never the raw `userAccountId`), the epic key, the outcome, and duration values, and contains neither the raw Fireworks API key nor any `Activity_Event` excerpt text, even when those excerpts are injected into the run's evidence data.

**Validates: Requirements 13.1, 13.2, 6.3**

## Error Handling

| Failure | Where | Handling |
|---|---|---|
| Forge storage write fails during event capture | Event Capture | Log error with event identifier; return normally, no exception propagates to the trigger runtime (Req 2.5). |
| Teamwork Graph API errors or returns empty | Teamwork Graph Client | Treat as `errored: true`, empty artifact list; Inference Engine proceeds and sets `lacksGraphContext: true` (Req 4.3). |
| Fireworks response fails validation (first attempt) | Inference Engine | Discard response, retry once (Req 5.4). |
| Fireworks response fails validation (second attempt) | Inference Engine | Return `{ kind: 'error', category: 'validation_failed' }`; Issue Panel shows this category and a retry control (Req 5.4, 7.6). |
| Fireworks times out (>5s) or returns non-2xx | Inference Engine | Categorize via `categorizeFailure`; return `{ kind: 'error', category }` (Req 5.5). |
| Jira REST API rejects an applied action | Apply Action flow | Return `{ kind: 'rejected', reason }`; Issue Panel shows the reason and keeps the action available for retry, no `AppliedAction` is written (Req 8.5). |
| Replay invoked without opt-in | Replay Command | Write nothing; return/display "opt-in required" (Req 11.6). |
| MCP tool invoked without opt-in | MCP Tool | Return `{ ok: false, error: 'opt_in_required' }` (Req 10.3). |
| Rovo agent asked without opt-in | Rovo Agent | Return `opt_in_required` answer with how-to-opt-in text (Req 9.4). |

All error paths return typed result values (`InferenceResult`, `ApplyResult`, etc.) rather than throwing, so UI layers (Issue Panel, Rovo Agent, MCP Tool) can pattern-match on outcome without try/catch around business logic. Forge function-level exceptions (e.g. truly unexpected errors) are still caught at the outermost handler and logged with redacted content per Property 30, consistent with Requirement 13.2.

## Testing Strategy

**Property-based tests** (fast-check, since the implementation is TypeScript/JavaScript on Forge) implement Properties 1-30 above, each as a single property test configured for a minimum of 100 iterations, tagged with a comment referencing its design property, e.g.:

```typescript
// Feature: intent-flow, Property 9: Insufficient flag matches window size
test.prop([fc.array(activityEventArbitrary)])('insufficient iff window.length < 3', (window) => { ... });
```

All properties are implemented purely against in-memory fakes (an in-memory `Activity_Store` implementation, a mocked `fetch` for Fireworks, a mocked Jira/Teamwork client) — no property test makes a real network call, keeping the suite fast and free of flakiness from external services.

**Unit/example tests** cover the pieces that prework classified as EXAMPLE, EDGE_CASE, INTEGRATION or SMOKE rather than PROPERTY:

- Consent prompt content and copy (Req 1.2).
- Opt-in write path (Req 1.3).
- Storage-write-failure logging path with a failing storage mock (Req 2.5 edge case).
- Teamwork Graph Client against a mocked HTTP client, 1-2 examples (Req 4.1).
- Prompt builder contains features/evidence/titles in one request (Req 5.1); request uses structured JSON response format (Req 5.2).
- Fake-clock-based latency measurement (Req 5.6, 12.2) and elapsed-time counter ticking under fake timers (Req 12.4).
- Hypothesis storage write with timestamp (Req 5.8).
- Manifest/config smoke checks: Fireworks domain declared as egress permission (Req 6.1), API key read from encrypted env var with no hardcoded key (Req 6.2), no Forge Remote declaration present (Req 6.4), model name configurable via env var (Req 12.1).
- Issue Panel component flows: loading state before first hypothesis (Req 7.2), error category + retry control rendering for each of the three categories (Req 7.6), refresh control triggering a new inference and replacing the display (Req 7.7), graph-context-missing notice in both states (Req 7.8).
- Applied action storage + displayed issue keys, one example per action type (Req 8.4); Jira REST execution wiring against a mocked client (Req 8.2).
- Rovo agent phrasing recognition table (Req 9.1); no-stored-hypothesis triggers inference (Req 9.3).
- MCP tool shape check against a mocked backend (Req 10.1).
- Seed dataset fixture assertions: at least 12 events, depicting an epic split (Req 11.1); timed replay with injected short delays verifying sequencing (Req 11.5); replay-without-opt-in blocks writes (Req 11.6).

This split keeps the property suite focused on deterministic, input-varying logic (feature extraction, validation, rendering, truncation, idempotence, redaction) while unit and integration tests handle UI copy, specific interaction flows, and external service wiring — consistent with the “Decision Guide: Property Test vs Integration Test” used during prework.

Submission/process requirements (14, 15, 16 — repository contents, build log, Nexus usage evidence, scope boundaries) are not part of the automated test suite; they are verified by manual checklist review of the repository and `Submission_Package` before each hackathon deadline.
