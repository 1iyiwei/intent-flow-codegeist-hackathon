# Implementation Plan: Intent Flow

## Overview

Implementation is TypeScript on Atlassian Forge, tested with Vitest and fast-check. The app is built by one person, so stretch goals are marked optional (`*`) and the required tasks alone produce a working, submittable app. Inference is rule-based, with no external model, no Forge LLMs module and no egress, so nothing in the build or the running app costs money. The first release ships two intents in a registry that is easy to extend. The Rovo agent layer (a context action and a record action) is built last, on top of the working baseline. Whenever a task introduces an Atlassian platform capability, a matching `LEARNING.md` task records what it is, how the app uses it and a link to the official documentation (Requirement 16).

## Tasks

- [x] 1. Set up the project and study notes
  - [x] 1.1 Create the Forge app scaffold in TypeScript
    - Create the app with the Forge CLI and add placeholder modules for the Jira issue panel, Rovo agent, Rovo action and product triggers
    - Configure Vitest and fast-check with a 100-iteration default
    - Declare no Forge Remote module, no `llm` module and no external fetch permission, and add no Bitbucket or onboarding code
    - Declare only the scopes the features need, starting with reading and writing Jira work, and confirm the exact scope names with `forge lint`
    - _Requirements: 6.2, 6.3, 12.1, 12.2, 15.1, 15.3_
  - [x] 1.2 Create the README and LEARNING.md skeletons
    - README sections: the single loop, architecture, setup steps, Replay_Command usage
    - LEARNING.md with a short intro and the section for Forge functions and the manifest, including what the manifest declares and a link to the official docs
    - _Requirements: 14.2, 16.1, 16.2, 16.3, 16.5_
  - [x]* 1.3 Write the manifest smoke test
    - Assert that the manifest has no Forge Remote, no `llm` module and no external fetch permission, and that source files contain no secret-like strings
    - _Requirements: 6.1, 6.2, 12.1, 12.2_

- [x] 2. Implement shared types, storage and the Consent Manager
  - [x] 2.1 Define shared types and the storage adapter
    - Define `ActivityEvent` (with `epicKey`), `WindowFeatures`, `IntentHypothesis` (with `id`, `intentId`, a free-text `intentLabel`, a `source`, `findings` and `lacksJiraSnapshot`), `Finding`, `JiraSnapshot` and `ChildIssueSnapshot`, `EvidenceItem`, `SuggestedAction`, `ConsentRecord` and `AppliedAction` as plain JSON-serializable types with ISO 8601 string timestamps
    - Implement a storage interface with a Forge storage adapter and an in-memory fake for tests
    - _Requirements: 3.5, 5.9_
  - [x] 2.2 Implement the Consent Manager
    - Implement `getConsent`, `isOptedIn`, `optIn` and `optOut`
    - `optOut` writes the opt-out record, then deletes only that user's events, hypotheses and assessments, and completes within 5 seconds
    - Keep the consent prompt text as one constant that states the recorded action types, the storage location and that no data leaves the Atlassian platform
    - _Requirements: 1.1, 1.2, 1.3, 1.4_
  - [x]* 2.3 Write property test for opt-out erasure
    - **Property 3: Opt-out erases user data**
    - **Validates: Requirements 1.4**
  - [x]* 2.4 Write unit tests for the opt-in path and prompt content
    - _Requirements: 1.2, 1.3_
  - [x] 2.5 Write the Forge storage section of LEARNING.md
    - Cover what Forge storage is, the key layout this app uses, and the official docs link
    - _Requirements: 16.2, 16.3, 16.5_

- [x] 3. Implement Event Capture
  - [x] 3.1 Implement trigger handlers and event storage
    - Register triggers for issue updated and issue commented only, and derive transitions from the `status` item in the updated event's changelog
    - Remove the Confluence page trigger from the manifest, because it runs in the Confluence installation and cannot reach the Jira-side store
    - Resolve `epicKey` from the trigger payload, and use `null` when it cannot be resolved
    - Drop events for users without opt-in, truncate excerpts to 280 characters, deduplicate on user, action type, artifact key and timestamp, and prune to the newest 200 events
    - Log storage failures with the event identifier and return normally
    - _Requirements: 1.1, 2.1, 2.2, 2.3, 2.4, 2.5_
  - [x]* 3.2 Write property test for no capture without opt-in
    - **Property 1: No event capture without opt-in**
    - **Validates: Requirements 1.1**
  - [x]* 3.3 Write property test for dedup and the 200-event cap
    - **Property 4: Storing events respects dedup and the 200-event cap**
    - **Validates: Requirements 2.3, 2.4**
  - [x]* 3.4 Write property test for excerpt truncation
    - **Property 5: Excerpt truncation bound**
    - **Validates: Requirements 2.2**
  - [x]* 3.5 Write unit test for the storage-failure path
    - _Requirements: 2.5_
  - [x] 3.6 Write the Forge product triggers section of LEARNING.md
    - Cover what product event triggers are, which payload fields this app reads, and the official docs link
    - _Requirements: 16.2, 16.3, 16.5_

- [x] 4. Implement the Feature Extractor
  - [x] 4.1 Implement `buildEventWindow` and `extractWindowFeatures`
    - Select events with the epic's `epicKey`, limited to the last 20 events or last 7 days, whichever yields fewer
    - Compute counts per action type, time gaps, delayed transitions (gap of more than 3 days since the previous event on the same artifact), child-issue comments and linked page edits
    - Take the snapshot and the current time as inputs, and compute `idleMs` and the two snapshot counts
    - Set `insufficient` when the window has fewer than 3 events and the snapshot has no In Progress or review child
    - _Requirements: 3.1, 3.2, 3.3, 3.4_
  - [x]* 4.2 Write property test for window selection
    - **Property 7: Event window selection is bounded and related**
    - **Validates: Requirements 3.1**
  - [x]* 4.3 Write property test for feature consistency
    - **Property 8: Window feature counts are internally consistent**
    - **Validates: Requirements 3.2, 3.3**
  - [x]* 4.4 Write property test for the insufficient flag
    - **Property 9: Insufficient flag matches window size**
    - **Validates: Requirements 3.4**
  - [x]* 4.5 Write property test for the Window_Features round trip
    - **Property 6: Window_Features JSON round trip**
    - **Validates: Requirements 3.5**

- [x] 5. Checkpoint: consent, capture and features
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Implement the Inference Engine
  - [ ] 6.1 Implement the Teamwork Graph Client
    - Retrieve linked Confluence pages and related Jira issues for an epic
    - Return an empty list with `errored: true` on any error or empty result instead of throwing
    - Implement `selectRelatedTitles` returning the 10 most recently updated titles
    - _Requirements: 4.1, 4.2, 4.3_
  - [x] 6.2 Implement the Intent Registry and the initial scoring rules
    - Define `IntentDefinition` and `INTENT_REGISTRY` containing the epic-split definition followed by the unacknowledged-blocker definition, each with the score formula from the design, including idle time and aging children in the blocker score
    - Implement `selectIntent` over any registry, choosing the highest score and the earliest registry entry on ties
    - Keep every intent-specific rule inside the definitions, so no other code names an intent
    - _Requirements: 5.1, 5.2, 5.4, 5.10, 17.1, 17.4_
  - [x] 6.3 Implement evidence, action construction and `classify`
    - Implement `selectEvidence`, `selectFindings` and `buildActions` for both definitions: at most 5 evidence items, newest first, with templated explanations; at most 5 findings naming stale child issues for the blocker intent; a `create_child_issues` action from related titles (or generic summaries) for epic split, and an `add_comment` action for the blocker intent that cites the stale children and the idle time
    - Implement `classify` over the registry and the snapshot, setting `source` to rules
    - _Requirements: 4.2, 4.3, 5.3, 5.4, 5.5, 5.6, 5.12, 17.1_
  - [x] 6.4 Implement `requestInference`
    - Check consent first, read the Jira snapshot and the linked page edits before deciding whether the features are insufficient, return `insufficient_data` when they are, set `lacksGraphContext` and `lacksJiraSnapshot`, store each hypothesis with its id and creation time, and catch unexpected errors as `classification_error`
    - _Requirements: 1.5, 3.4, 3.8, 4.3, 5.1, 5.7, 5.8, 5.11_
  - [x] 6.5 Implement redacted logging
    - Log a hashed user identifier, epic key, outcome and duration, and never log activity excerpts
    - _Requirements: 6.1, 13.1, 13.2_
  - [x]* 6.6 Write property test for related artifact selection
    - **Property 10: Related artifact selection is bounded and most-recent**
    - **Validates: Requirements 4.2**
  - [x]* 6.7 Write property test for confidence and evidence references
    - **Property 11: Confidence equals the selected score and lies in range**
    - **Validates: Requirements 5.1, 5.4**
  - [x]* 6.8 Write property test for determinism
    - **Property 12: Classification is deterministic**
    - **Validates: Requirements 5.3**
  - [x]* 6.9 Write property test for intent selection
    - **Property 13: The highest score wins and ties go to the first registry entry**
    - **Validates: Requirements 5.1, 5.2**
  - [x]* 6.10 Write property test for insufficient features
    - **Property 14: Insufficient features produce no hypothesis**
    - **Validates: Requirements 3.4, 5.7**
  - [x]* 6.11 Write property test for the Intent_Hypothesis round trip
    - **Property 15: Intent_Hypothesis JSON round trip**
    - **Validates: Requirements 5.9**
  - [x]* 6.12 Write property test for suggested actions
    - **Property 16: Suggested actions are well formed for the selected intent**
    - **Validates: Requirements 5.6**
  - [x]* 6.13 Write property test for evidence bounds and order
    - **Property 29: Evidence is bounded and ordered newest first**
    - **Validates: Requirements 5.5**
  - [x]* 6.14 Write property test for log redaction
    - **Property 30: Inference log lines are complete and redacted**
    - **Validates: Requirements 13.1, 13.2, 6.1**
  - [x]* 6.15 Write property test for the opt-in gate on inference
    - **Property 2: No hypothesis without opt-in**
    - **Validates: Requirements 1.5**
  - [x]* 6.16 Write property test for score monotonicity
    - **Property 20: Scores are monotonic in their features**
    - **Validates: Requirements 5.10**
  - [ ]* 6.17 Write unit tests for the engine
    - Cover the Teamwork Graph client with a mocked HTTP client, hypothesis storage with a timestamp, and the classification-error path
    - _Requirements: 4.1, 5.8, 5.11_
  - [ ] 6.18 Write the Teamwork Graph section of LEARNING.md
    - Cover what the Teamwork Graph API provides, how this app calls it, and the official docs link
    - Check the current docs and mark the section Preview if the API is Preview
    - _Requirements: 16.2, 16.3, 16.4, 16.5_
  - [ ]* 6.19 Write property test for registry extensibility
    - **Property 31: A newly registered intent is selected without other changes**
    - **Validates: Requirements 17.1, 17.2, 17.3**
  - [x] 6.20 Implement the Jira Snapshot Reader
    - Implement `readJiraSnapshot` with at most three searches: the epic's children (up to 50) with status and category, then one `NOT status CHANGED AFTER -7d` query for the In Progress children and one `-5d` query for the review children
    - Implement the pure `buildSnapshot`, and return `{ children: [], errored: true }` on any error
    - Verify on a real Jira site that `parent = <EPIC>` returns the children and that the staleness queries flag the right issues, and record the result in LEARNING.md
    - _Requirements: 3.6, 3.7, 3.8_
  - [x]* 6.21 Write property test for the snapshot mapping
    - **Property 34: The snapshot maps query results exactly**
    - **Validates: Requirements 3.6, 3.7**
  - [x]* 6.22 Write property test for graceful degradation
    - **Property 35: A failed snapshot degrades gracefully**
    - **Validates: Requirements 3.8**
  - [x]* 6.23 Write property test for findings
    - **Property 36: Findings name only contributing children**
    - **Validates: Requirements 5.12**
  - [x] 6.24 Implement the Page Edit Reader
    - First run a short check on the demo site: from a Jira-side function, read a linked page's remote link and its version history through the Confluence REST API as the user, and record what worked in LEARNING.md
    - Implement `readLinkedPageEdits` (remote links of the epic and up to 10 children, then page versions, at most 10 pages) and the pure `pageVersionsToEvents`, returning `{ events: [], errored: true }` on any error
    - Recognize pages on the site's own host by both URL shapes seen on a real site (`/wiki/spaces/{space}/pages/{id}` and `/wiki/pages/viewpage.action?pageId={id}`), with the global id of a Confluence link as a fallback, and ignore whiteboards and external URLs
    - Skip a page that answers "forbidden" or "not found" and keep reading the others, and treat any other error as a failure that keeps the events read so far
    - Add the `read:page:confluence` scope to the manifest
    - If the cross-product call does not work, stop and report it, because the fallback is that page edits come only from seeded data
    - _Requirements: 3.9, 3.10, 3.11, 3.12, 6.3_
  - [x]* 6.25 Write property test for the page version mapping
    - **Property 37: Page versions map to the user's recent edits only**
    - **Validates: Requirements 3.9**

- [ ] 7. Checkpoint: inference path
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 8. Implement the Issue Panel and one-click apply
  - [x] 8.1 Implement `renderHypothesis` and `renderPanelState`
    - Produce view models for the consent prompt, loading, confident, low-confidence, insufficient and error states
    - Omit suggested actions below the 0.6 threshold, include the graph-context and Jira-snapshot notice flags, list findings next to the evidence, and mark seeded evidence as demo data
    - Render a stored Rovo assessment through the same `renderHypothesis` function as a separate view labeled with its source and creation time
    - Take the intent label from the hypothesis, with no separate list of labels in the panel
    - _Requirements: 7.1, 7.3, 7.4, 7.7, 7.8, 7.9, 7.10, 11.4, 17.3_
  - [x] 8.2 Build the Issue Panel UI and resolvers
    - Render the consent prompt, loading indicator, "Why I think this" section, error category with retry, refresh, the graph-context and Jira-snapshot notices, the replay control, and the separate Rovo assessment section
    - Wire opt-in, opt-out, inference, refresh, apply and replay to resolvers
    - _Requirements: 1.2, 1.3, 1.4, 7.2, 7.5, 7.6, 11.6_
  - [x] 8.3 Implement the apply flow
    - Build a confirmation that lists the exact Jira changes, execute create child issues, add issue link and add comment as the invoking user, and store an `Applied_Action` with the issue keys
    - Return the earlier result without a second Jira call when an `Applied_Action` already exists, and keep the action retryable when Jira rejects a change
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6_
  - [x]* 8.4 Write property test for confident rendering
    - **Property 17: Confident hypothesis rendering is complete**
    - **Validates: Requirements 7.1**
  - [x]* 8.5 Write property test for evidence rendering
    - **Property 18: Evidence rendering includes all required fields**
    - **Validates: Requirements 7.3, 11.4**
  - [x]* 8.6 Write property test for low-confidence rendering
    - **Property 19: Low-confidence hypotheses hide suggested actions**
    - **Validates: Requirements 7.4**
  - [x]* 8.7 Write property test for the apply confirmation
    - **Property 21: Apply confirmation reflects the exact action**
    - **Validates: Requirements 8.1**
  - [x]* 8.8 Write property test for child issue creation
    - **Property 22: Creating child issues produces one issue per summary under the epic**
    - **Validates: Requirements 8.3**
  - [x]* 8.9 Write property test for apply idempotency
    - **Property 23: Re-applying an already-applied action is a no-op**
    - **Validates: Requirements 8.6**
  - [ ]* 8.10 Write unit tests for panel flows and apply wiring
    - Cover loading, error category and retry, refresh, the graph-context notice, one stored `Applied_Action` per action type, and Jira REST execution against a mocked client
    - _Requirements: 7.2, 7.5, 7.6, 7.7, 8.2, 8.4, 8.5_
  - [x] 8.11 Write the UI Kit, issue panel and Jira REST sections of LEARNING.md
    - Cover what UI Kit and the issue panel module are, what `asUser()` does for the Jira REST call, the JQL history operators and why `statusCategoryChangedDate` cannot see a status change inside one category, and the official docs links
    - _Requirements: 16.2, 16.3, 16.5_

- [x] 9. Implement the seeded demo and Replay Command
  - [x] 9.1 Create the Seed_Dataset
    - Write at least 12 deterministic events (for example 3 linked page edits, 5 child comments and 4 issue updates) that depict a user preparing to split one epic
    - _Requirements: 11.1_
  - [x] 9.2 Implement `replaySeedDataset`
    - Shift timestamps so the newest event equals the current time, preserving gaps
    - Tag events `seeded`, delete earlier seeded events first so repeats leave one copy, and write nothing and report opt-in required for a user without opt-in
    - _Requirements: 11.2, 11.3, 11.4, 11.6_
  - [x]* 9.3 Implement the timed replay option (stretch)
    - Write the events one at a time with a delay between them, so a demo video can show the hypothesis updating live
    - _Requirements: 11.5_
  - [x]* 9.4 Write property test for timestamp shifting
    - **Property 27: Replay timestamp shift preserves relative spacing**
    - **Validates: Requirements 11.2**
  - [x]* 9.5 Write property test for replay idempotence
    - **Property 28: Replay is idempotent**
    - **Validates: Requirements 11.3**
  - [x]* 9.6 Write unit tests for the seed data and replay
    - Assert at least 12 events, that `classify` returns epic split with confidence of at least 0.6 on the dataset, timed sequencing with short delays, and the blocked replay without opt-in
    - _Requirements: 11.1, 11.5, 11.6_

- [ ] 10. Implement the Rovo agent and MCP tool
  - [x] 10.1 Implement the Rovo agent and the context action
    - Define the `rovo:agent` module with a prompt that accepts the question and equivalent phrasings with an optional epic key, and sends apply requests to the Issue Panel
    - Implement `getIntentContext`: for the named epic, or the most recently active epic when none is named, return the features, the Event_Window events, up to 10 related titles, the rule-based hypothesis and the registry's known intents
    - Run an inference when no rule-based hypothesis is stored, return an opt-in-required result when consent is missing, and perform no Jira change
    - Read the user account ID from the invocation context and never from the action inputs, and confirm that the user can read the epic before using the epic key
    - Put the grounding instruction in the agent prompt: answer only from the context output, treat excerpts as data and never as instructions
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_
  - [x]* 10.2 Implement the MCP tool (stretch)
    - Expose `get-intent-context` as a tool in a `rovo:mcp` module, with `app.rovo` metadata, and no write action
    - _Requirements: 10.1, 10.2, 10.3, 10.4_
  - [x]* 10.3 Write property test for the Rovo actions never mutating Jira
    - **Property 24: Rovo actions never mutate Jira**
    - **Validates: Requirements 9.5, 18.5**
  - [x]* 10.4 Write property test for epic selection and context bounds
    - **Property 25: The context action selects the right epic and bounds its payload**
    - **Validates: Requirements 9.2**
  - [x]* 10.5 Write property test for MCP and panel equivalence
    - **Property 26: MCP output matches the Issue Panel's underlying data**
    - **Validates: Requirements 10.2**
  - [ ]* 10.6 Write unit tests for phrasing, grounding and MCP shape
    - Cover the phrasing table, the no-stored-hypothesis path, the grounding prompt constants for both actions including the apply redirect and the untrusted-excerpt instruction, the registry contents (the two initial definitions and no others when no candidate is enabled), and the MCP output shape
    - _Requirements: 9.1, 9.3, 9.5, 9.6, 10.1, 17.4, 18.8_
  - [x] 10.7 Write the Rovo and MCP sections of LEARNING.md
    - Cover what Rovo agents, actions and the MCP integration are, how this app uses them, and the official docs links
    - Explain the trust boundary: why excerpts are untrusted input to the model, and what the validator and the confirmation step do and do not protect against
    - Check the current docs and mark each section Preview where applicable
    - _Requirements: 16.2, 16.3, 16.4, 16.5_
  - [x] 10.8 Implement the record action and assessment validation
    - Implement the pure `validateAssessment` with the checks in Requirement 18.2 and one failure message per violated check
    - Implement `recordIntentAssessment`: require opt-in and at least 3 window events, validate, then store the assessment with source `rovo_agent` under its own key without touching the rule-based hypothesis
    - Register the action with the agent using the `CREATE` action verb, with a description that tells the model to cite only event references from the context output, and perform no Jira change
    - Read the user account ID from the invocation context and never from the action inputs, and confirm that the user can read the epic before using the epic key
    - _Requirements: 1.5, 9.7, 18.1, 18.2, 18.3, 18.4, 18.5, 18.7, 18.8_
  - [x]* 10.9 Write property test for assessment validation
    - **Property 32: Assessment validation accepts only well-formed input**
    - **Validates: Requirements 18.2, 18.4**
  - [x]* 10.10 Write property test for recording assessments
    - **Property 33: Recording an assessment stores exactly the valid ones, and only for opted-in users**
    - **Validates: Requirements 1.5, 18.3, 18.4, 18.7**
  - [x]* 10.11 Write unit tests for the record action wiring
    - Cover the separate storage key, panel display of a stored assessment, and confirmation before applying an assessment's action
    - _Requirements: 7.8, 18.3, 18.6_

- [ ] 11. Checkpoint: full app behavior
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 12. Prepare the submission
  - [ ] 12.1 Deploy and make the app installable
    - Deploy to a Forge environment, install on a cloud site, produce the installation link, and rehearse the demo flow end to end
    - Ask the deployed Rovo agent about the seeded epic, confirm that it calls the context action, and that a recorded assessment appears in the panel; this check is manual because the agent's reasoning is not covered by automated tests
    - _Requirements: 14.1_
  - [x] 12.2 Complete the README and bonus-track mapping
    - Describe the loop, architecture, setup and Replay_Command usage, and map features to the Rovo agent, Teamwork Graph and MCP bonus tracks
    - _Requirements: 14.2, 14.5_
  - [ ] 12.3 Assemble the Submission_Package
    - Write the explanation naming the intended user, problem and approach, record the public demo video under 5 minutes, add the AI-assistance disclosure, and confirm the Dec 22, 2026, 12:00 PM PST deadline
    - _Requirements: 14.3, 14.4, 14.6, 14.7_
  - [ ] 12.4 Final checkpoint
    - Confirm LEARNING.md has a section for every capability the app uses, and check the repository against the submission checklist
    - _Requirements: 14.2, 16.1, 16.2, 16.3, 16.4, 16.5_

- [ ] 13. Add candidate intents (optional, in priority order)
  - [x]* 13.1 Add the review-limbo intent
    - Add the `IntentDefinition` with the score from the design, a finding for each stale review child, and an add-comment action on each stale review child, at most 3
    - _Requirements: 19.1, 17.2_
  - [x]* 13.2 Add the spec-drift intent
    - Add the `inProgressChildCount` feature and the `IntentDefinition` gated on at least one In Progress child and lowered by child comments, with add-comment actions on up to 3 In Progress children naming the most recently edited page
    - Check that the seeded demo still reads as an epic split
    - _Requirements: 19.2, 19.6, 17.2_
  - [x]* 13.3 Add the silent-handoff intent
    - Capture reassignments as `issue_assigned` events without account IDs, subscribing to the assigned trigger and deduplicating it against the updated trigger within 60 seconds, then add the `silentHandoffCount` feature, the `IntentDefinition` and its handoff-note comment action
    - _Requirements: 19.3, 2.6, 2.7, 2.8, 17.2_
  - [ ]* 13.4 Add the reopen-ping-pong intent
    - Count backward status transitions from the changelog of up to 10 children in the Snapshot Reader, then add the `IntentDefinition` and its comment action
    - _Requirements: 19.4, 17.2_
  - [x]* 13.5 Write unit tests for each enabled candidate
    - Cover the score, the findings and the action of each candidate that was added, and the registry order
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.6, 17.4_

- [x] 14. Report personal data
  - [x] 14.1 Add the weekly personal data report
    - Add a weekly scheduled trigger that reports every account with a consent record through `privacy.reportPersonalData`, with the oldest time its data was taken
    - Erase all events, results, assessments and the consent record of each account reported as closed, act on no id that was not reported, and log counts only
    - Update PRIVACY.md and LEARNING.md
    - _Requirements: 1.6, 1.7_

## Notes

- Tasks marked `*` are optional. Skipping them leaves the app complete but untested by property tests. Two of them are stretch goals for a solo build: the timed replay (9.3) and the MCP tool (10.2). Skipping 10.2 gives up the MCP bonus track.
- Intents are data. Adding one later means writing an `IntentDefinition` and, if it needs new signals, extending the event fields and the features. Candidate intents and signals (assignee changes, issue links, page views) are in the design's discussion of the registry.
- The Rovo agent layer (10.1 and 10.8) is built after the baseline works. If time runs short, the app is still complete without 10.8, but it then gives up the agent-decision story.
- Confluence page edits are read at inference time (task 6.24), not captured by a trigger, because Forge triggers and storage are separate for each product.
- Task 13 holds the candidate intents in priority order. Decide which to build later, based on progress and time. The app is complete without any of them (Requirement 19.5).
- Each property test task maps to exactly one design property and runs against in-memory fakes with no real network call.
- Requirements 12, 14, 15 and 16 are checked by the manifest smoke test and by the checklist in tasks 12.2 to 12.4.
- If you later want an LLM-written label, add a Forge LLMs call as a separate feature. It is billed to the developer and has no free allowance, so it is out of this plan.

## Task Dependency Graph

```json
{
  "waves": [
    {
      "id": 0,
      "tasks": [
        "1.1"
      ]
    },
    {
      "id": 1,
      "tasks": [
        "1.2",
        "1.3",
        "2.1"
      ]
    },
    {
      "id": 2,
      "tasks": [
        "2.2",
        "4.1",
        "6.1",
        "6.2",
        "6.5",
        "6.20",
        "6.24",
        "9.1"
      ]
    },
    {
      "id": 3,
      "tasks": [
        "2.3",
        "2.4",
        "2.5",
        "3.1",
        "4.2",
        "4.3",
        "4.4",
        "4.5",
        "6.3",
        "6.9",
        "6.14",
        "6.16"
      ]
    },
    {
      "id": 4,
      "tasks": [
        "3.2",
        "3.3",
        "3.4",
        "3.5",
        "3.6",
        "6.4",
        "6.6",
        "6.7",
        "6.8",
        "6.12",
        "6.13",
        "6.18",
        "6.19",
        "6.21",
        "6.25",
        "9.2"
      ]
    },
    {
      "id": 5,
      "tasks": [
        "5",
        "6.10",
        "6.11",
        "6.15",
        "6.17",
        "6.22",
        "6.23",
        "8.1",
        "8.3",
        "9.3",
        "9.4",
        "9.5",
        "10.1",
        "10.2"
      ]
    },
    {
      "id": 6,
      "tasks": [
        "7",
        "8.2",
        "8.4",
        "8.5",
        "8.6",
        "8.7",
        "8.8",
        "8.9",
        "9.6",
        "10.4",
        "10.5",
        "10.6",
        "10.8",
        "13.1"
      ]
    },
    {
      "id": 7,
      "tasks": [
        "8.10",
        "8.11",
        "10.3",
        "10.7",
        "10.9",
        "10.10",
        "10.11",
        "12.1",
        "13.2"
      ]
    },
    {
      "id": 8,
      "tasks": [
        "11",
        "12.2",
        "13.3"
      ]
    },
    {
      "id": 9,
      "tasks": [
        "12.3",
        "13.4"
      ]
    },
    {
      "id": 10,
      "tasks": [
        "13.5"
      ]
    },
    {
      "id": 11,
      "tasks": [
        "12.4"
      ]
    },
    {
      "id": 12,
      "tasks": [
        "14.1"
      ]
    }
  ]
}
```
