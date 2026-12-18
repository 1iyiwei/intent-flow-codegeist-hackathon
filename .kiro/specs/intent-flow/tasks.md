# Implementation Plan: Intent Flow

## Overview

Implementation is TypeScript on Atlassian Forge, tested with Vitest and fast-check. The app is built by one person, so stretch goals are marked optional (`*`) and the required tasks alone produce a working, submittable app. Inference is rule-based, with no external model, no Forge LLMs module and no egress, so nothing in the build or the running app costs money. Whenever a task introduces an Atlassian platform capability, a matching `LEARNING.md` task records what it is, how the app uses it and a link to the official documentation (Requirement 16).

## Tasks

- [ ] 1. Set up the project and study notes
  - [ ] 1.1 Create the Forge app scaffold in TypeScript
    - Create the app with the Forge CLI and add placeholder modules for the Jira issue panel, Rovo agent, Rovo action and product triggers
    - Configure Vitest and fast-check with a 100-iteration default
    - Declare no Forge Remote module, no `llm` module and no external fetch permission, and add no Bitbucket or onboarding code
    - _Requirements: 6.2, 12.1, 12.2, 15.1, 15.3_
  - [ ] 1.2 Create the README and LEARNING.md skeletons
    - README sections: the single loop, architecture, setup steps, Replay_Command usage
    - LEARNING.md with a short intro and the section for Forge functions and the manifest, including what the manifest declares and a link to the official docs
    - _Requirements: 14.2, 16.1, 16.2, 16.3, 16.5_
  - [ ]* 1.3 Write the manifest smoke test
    - Assert that the manifest has no Forge Remote, no `llm` module and no external fetch permission, and that source files contain no secret-like strings
    - _Requirements: 6.1, 6.2, 12.1, 12.2_

- [ ] 2. Implement shared types, storage and the Consent Manager
  - [ ] 2.1 Define shared types and the storage adapter
    - Define `ActivityEvent` (with `epicKey`), `WindowFeatures`, `IntentHypothesis` (with `id`), `EvidenceItem`, `SuggestedAction`, `ConsentRecord` and `AppliedAction` as plain JSON-serializable types with ISO 8601 string timestamps
    - Implement a storage interface with a Forge storage adapter and an in-memory fake for tests
    - _Requirements: 3.5, 5.9_
  - [ ] 2.2 Implement the Consent Manager
    - Implement `getConsent`, `isOptedIn`, `optIn` and `optOut`
    - `optOut` writes the opt-out record, then deletes only that user's events and hypotheses, and completes within 5 seconds
    - Keep the consent prompt text as one constant that states the recorded action types, the storage location and that no data leaves the Atlassian platform
    - _Requirements: 1.1, 1.2, 1.3, 1.4_
  - [ ]* 2.3 Write property test for opt-out erasure
    - **Property 3: Opt-out erases user data**
    - **Validates: Requirements 1.4**
  - [ ]* 2.4 Write unit tests for the opt-in path and prompt content
    - _Requirements: 1.2, 1.3_
  - [ ] 2.5 Write the Forge storage section of LEARNING.md
    - Cover what Forge storage is, the key layout this app uses, and the official docs link
    - _Requirements: 16.2, 16.3, 16.5_

- [ ] 3. Implement Event Capture
  - [ ] 3.1 Implement trigger handlers and event storage
    - Register triggers for issue updated, commented, transitioned and Confluence page updated
    - Resolve `epicKey` from the trigger payload, and use `null` when it cannot be resolved
    - Drop events for users without opt-in, truncate excerpts to 280 characters, deduplicate on user, action type, artifact key and timestamp, and prune to the newest 200 events
    - Log storage failures with the event identifier and return normally
    - _Requirements: 1.1, 2.1, 2.2, 2.3, 2.4, 2.5_
  - [ ]* 3.2 Write property test for no capture without opt-in
    - **Property 1: No event capture without opt-in**
    - **Validates: Requirements 1.1**
  - [ ]* 3.3 Write property test for dedup and the 200-event cap
    - **Property 4: Storing events respects dedup and the 200-event cap**
    - **Validates: Requirements 2.3, 2.4**
  - [ ]* 3.4 Write property test for excerpt truncation
    - **Property 5: Excerpt truncation bound**
    - **Validates: Requirements 2.2**
  - [ ]* 3.5 Write unit test for the storage-failure path
    - _Requirements: 2.5_
  - [ ] 3.6 Write the Forge product triggers section of LEARNING.md
    - Cover what product event triggers are, which payload fields this app reads, and the official docs link
    - _Requirements: 16.2, 16.3, 16.5_

- [ ] 4. Implement the Feature Extractor
  - [ ] 4.1 Implement `buildEventWindow` and `extractWindowFeatures`
    - Select events with the epic's `epicKey`, limited to the last 20 events or last 7 days, whichever yields fewer
    - Compute counts per action type, time gaps, delayed transitions (gap of more than 3 days since the previous event on the same artifact), child-issue comments and linked page edits
    - Set `insufficient` when the window has fewer than 3 events
    - _Requirements: 3.1, 3.2, 3.3, 3.4_
  - [ ]* 4.2 Write property test for window selection
    - **Property 7: Event window selection is bounded and related**
    - **Validates: Requirements 3.1**
  - [ ]* 4.3 Write property test for feature consistency
    - **Property 8: Window feature counts are internally consistent**
    - **Validates: Requirements 3.2, 3.3**
  - [ ]* 4.4 Write property test for the insufficient flag
    - **Property 9: Insufficient flag matches window size**
    - **Validates: Requirements 3.4**
  - [ ]* 4.5 Write property test for the Window_Features round trip
    - **Property 6: Window_Features JSON round trip**
    - **Validates: Requirements 3.5**

- [ ] 5. Checkpoint: consent, capture and features
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Implement the Inference Engine
  - [ ] 6.1 Implement the Teamwork Graph Client
    - Retrieve linked Confluence pages and related Jira issues for an epic
    - Return an empty list with `errored: true` on any error or empty result instead of throwing
    - Implement `selectRelatedTitles` returning the 10 most recently updated titles
    - _Requirements: 4.1, 4.2, 4.3_
  - [ ] 6.2 Implement the Scoring Rules and `selectIntent`
    - Implement `scoreEpicSplit` and `scoreBlocker` with the formulas in the design, and select the higher score with epic split winning ties
    - _Requirements: 5.1, 5.2, 5.4, 5.10_
  - [ ] 6.3 Implement evidence, action construction and `classify`
    - Build at most 5 evidence items, newest first, using the relevant action types for the selected intent, with templated explanations
    - Build the `create_child_issues` action from related titles (or generic summaries) for epic split, and the `add_comment` action for the blocker intent
    - _Requirements: 4.2, 4.3, 5.3, 5.4, 5.5, 5.6_
  - [ ] 6.4 Implement `requestInference`
    - Check consent first, return `insufficient_data` when features are insufficient, set `lacksGraphContext`, store each hypothesis with its id and creation time, and catch unexpected errors as `classification_error`
    - _Requirements: 1.5, 3.4, 4.3, 5.1, 5.7, 5.8, 5.11_
  - [ ] 6.5 Implement redacted logging
    - Log a hashed user identifier, epic key, outcome and duration, and never log activity excerpts
    - _Requirements: 6.1, 13.1, 13.2_
  - [ ]* 6.6 Write property test for related artifact selection
    - **Property 10: Related artifact selection is bounded and most-recent**
    - **Validates: Requirements 4.2**
  - [ ]* 6.7 Write property test for confidence and evidence references
    - **Property 11: Confidence equals the selected score and lies in range**
    - **Validates: Requirements 5.1, 5.4**
  - [ ]* 6.8 Write property test for determinism
    - **Property 12: Classification is deterministic**
    - **Validates: Requirements 5.3**
  - [ ]* 6.9 Write property test for intent selection
    - **Property 13: The highest score wins and ties go to epic split**
    - **Validates: Requirements 5.1, 5.2**
  - [ ]* 6.10 Write property test for insufficient features
    - **Property 14: Insufficient features produce no hypothesis**
    - **Validates: Requirements 3.4, 5.7**
  - [ ]* 6.11 Write property test for the Intent_Hypothesis round trip
    - **Property 15: Intent_Hypothesis JSON round trip**
    - **Validates: Requirements 5.9**
  - [ ]* 6.12 Write property test for suggested actions
    - **Property 16: Suggested actions are well formed for the selected intent**
    - **Validates: Requirements 5.6**
  - [ ]* 6.13 Write property test for evidence bounds and order
    - **Property 29: Evidence is bounded and ordered newest first**
    - **Validates: Requirements 5.5**
  - [ ]* 6.14 Write property test for log redaction
    - **Property 30: Inference log lines are complete and redacted**
    - **Validates: Requirements 13.1, 13.2, 6.1**
  - [ ]* 6.15 Write property test for the opt-in gate on inference
    - **Property 2: No hypothesis without opt-in**
    - **Validates: Requirements 1.5**
  - [ ]* 6.16 Write property test for score monotonicity
    - **Property 20: Scores are monotonic in their features**
    - **Validates: Requirements 5.10**
  - [ ]* 6.17 Write unit tests for the engine
    - Cover the Teamwork Graph client with a mocked HTTP client, hypothesis storage with a timestamp, and the classification-error path
    - _Requirements: 4.1, 5.8, 5.11_
  - [ ] 6.18 Write the Teamwork Graph section of LEARNING.md
    - Cover what the Teamwork Graph API provides, how this app calls it, and the official docs link
    - Check the current docs and mark the section Preview if the API is Preview
    - _Requirements: 16.2, 16.3, 16.4, 16.5_

- [ ] 7. Checkpoint: inference path
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 8. Implement the Issue Panel and one-click apply
  - [ ] 8.1 Implement `renderPanelState`
    - Produce view models for the consent prompt, loading, confident, low-confidence, insufficient and error states
    - Omit suggested actions below the 0.6 threshold, include the graph-context notice flag, and mark seeded evidence as demo data
    - _Requirements: 7.1, 7.3, 7.4, 7.7, 11.4_
  - [ ] 8.2 Build the Issue Panel UI and resolvers
    - Render the consent prompt, loading indicator, "Why I think this" section, error category with retry, refresh, the graph-context notice, and the replay control
    - Wire opt-in, opt-out, inference, refresh, apply and replay to resolvers
    - _Requirements: 1.2, 1.3, 1.4, 7.2, 7.5, 7.6, 11.6_
  - [ ] 8.3 Implement the apply flow
    - Build a confirmation that lists the exact Jira changes, execute create child issues, add issue link and add comment as the invoking user, and store an `Applied_Action` with the issue keys
    - Return the earlier result without a second Jira call when an `Applied_Action` already exists, and keep the action retryable when Jira rejects a change
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6_
  - [ ]* 8.4 Write property test for confident rendering
    - **Property 17: Confident hypothesis rendering is complete**
    - **Validates: Requirements 7.1**
  - [ ]* 8.5 Write property test for evidence rendering
    - **Property 18: Evidence rendering includes all required fields**
    - **Validates: Requirements 7.3, 11.4**
  - [ ]* 8.6 Write property test for low-confidence rendering
    - **Property 19: Low-confidence hypotheses hide suggested actions**
    - **Validates: Requirements 7.4**
  - [ ]* 8.7 Write property test for the apply confirmation
    - **Property 21: Apply confirmation reflects the exact action**
    - **Validates: Requirements 8.1**
  - [ ]* 8.8 Write property test for child issue creation
    - **Property 22: Creating child issues produces one issue per summary under the epic**
    - **Validates: Requirements 8.3**
  - [ ]* 8.9 Write property test for apply idempotency
    - **Property 23: Re-applying an already-applied action is a no-op**
    - **Validates: Requirements 8.6**
  - [ ]* 8.10 Write unit tests for panel flows and apply wiring
    - Cover loading, error category and retry, refresh, the graph-context notice, one stored `Applied_Action` per action type, and Jira REST execution against a mocked client
    - _Requirements: 7.2, 7.5, 7.6, 7.7, 8.2, 8.4, 8.5_
  - [ ] 8.11 Write the UI Kit, issue panel and Jira REST sections of LEARNING.md
    - Cover what UI Kit and the issue panel module are, what `asUser()` does for the Jira REST call, and the official docs links
    - _Requirements: 16.2, 16.3, 16.5_

- [ ] 9. Implement the seeded demo and Replay Command
  - [ ] 9.1 Create the Seed_Dataset
    - Write at least 12 deterministic events (for example 3 linked page edits, 5 child comments and 4 issue updates) that depict a user preparing to split one epic
    - _Requirements: 11.1_
  - [ ] 9.2 Implement `replaySeedDataset`
    - Shift timestamps so the newest event equals the current time, preserving gaps
    - Tag events `seeded`, delete earlier seeded events first so repeats leave one copy, and write nothing and report opt-in required for a user without opt-in
    - _Requirements: 11.2, 11.3, 11.4, 11.6_
  - [ ]* 9.3 Implement the timed replay option (stretch)
    - Write the events one at a time with a delay between them, so a demo video can show the hypothesis updating live
    - _Requirements: 11.5_
  - [ ]* 9.4 Write property test for timestamp shifting
    - **Property 27: Replay timestamp shift preserves relative spacing**
    - **Validates: Requirements 11.2**
  - [ ]* 9.5 Write property test for replay idempotence
    - **Property 28: Replay is idempotent**
    - **Validates: Requirements 11.3**
  - [ ]* 9.6 Write unit tests for the seed data and replay
    - Assert at least 12 events, that `classify` returns epic split with confidence of at least 0.6 on the dataset, timed sequencing with short delays, and the blocked replay without opt-in
    - _Requirements: 11.1, 11.5, 11.6_

- [ ] 10. Implement the Rovo agent and MCP tool
  - [ ] 10.1 Implement the Rovo agent and action
    - Accept the question and equivalent phrasings with an optional epic key
    - Return label, confidence, top 3 evidence items and actions for the named epic, or the most recently active epic when none is named
    - Request an inference when none is stored, reply that opt-in is required when it is missing, redirect apply requests to the Issue Panel without any Jira change, and put the grounding instruction in the agent prompt
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6_
  - [ ]* 10.2 Implement the MCP tool (stretch)
    - Accept an epic key and return the same `IntentHypothesis` JSON the panel uses, or an opt-in-required error
    - _Requirements: 10.1, 10.2, 10.3_
  - [ ]* 10.3 Write property test for the Rovo agent never mutating Jira
    - **Property 24: Rovo agent never mutates Jira**
    - **Validates: Requirements 9.5**
  - [ ]* 10.4 Write property test for epic selection and evidence truncation
    - **Property 25: Rovo agent selects the right epic and truncates evidence**
    - **Validates: Requirements 9.2**
  - [ ]* 10.5 Write property test for MCP and panel equivalence
    - **Property 26: MCP output matches the Issue Panel's underlying data**
    - **Validates: Requirements 10.2**
  - [ ]* 10.6 Write unit tests for phrasing, grounding and MCP shape
    - Cover the phrasing table, the no-stored-hypothesis path, the grounding prompt constant and the MCP output shape
    - _Requirements: 9.1, 9.3, 9.6, 10.1_
  - [ ] 10.7 Write the Rovo and MCP sections of LEARNING.md
    - Cover what Rovo agents, actions and the MCP integration are, how this app uses them, and the official docs links
    - Check the current docs and mark each section Preview where applicable
    - _Requirements: 16.2, 16.3, 16.4, 16.5_

- [ ] 11. Checkpoint: full app behavior
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 12. Prepare the submission
  - [ ] 12.1 Deploy and make the app installable
    - Deploy to a Forge environment, install on a cloud site, produce the installation link, and rehearse the demo flow end to end
    - _Requirements: 14.1_
  - [ ] 12.2 Complete the README and bonus-track mapping
    - Describe the loop, architecture, setup and Replay_Command usage, and map features to the Rovo agent, Teamwork Graph and MCP bonus tracks
    - _Requirements: 14.2, 14.5_
  - [ ] 12.3 Assemble the Submission_Package
    - Write the explanation naming the intended user, problem and approach, record the public demo video under 5 minutes, add the AI-assistance disclosure, and confirm the Dec 22, 2026, 12:00 PM PST deadline
    - _Requirements: 14.3, 14.4, 14.6, 14.7_
  - [ ] 12.4 Final checkpoint
    - Confirm LEARNING.md has a section for every capability the app uses, and check the repository against the submission checklist
    - _Requirements: 14.2, 16.1, 16.2, 16.3, 16.4, 16.5_

## Notes

- Tasks marked `*` are optional. Skipping them leaves the app complete but untested by property tests. Two of them are stretch goals for a solo build: the timed replay (9.3) and the MCP tool (10.2). Skipping 10.2 gives up the MCP bonus track.
- Each property test task maps to exactly one design property and runs against in-memory fakes with no real network call.
- Requirements 12, 14, 15 and 16 are checked by the manifest smoke test and by the checklist in tasks 12.2 to 12.4.
- If you later want an LLM-written label, add a Forge LLMs call as a separate feature. It is billed to the developer and has no free allowance, so it is out of this plan.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "2.1"] },
    { "id": 2, "tasks": ["2.2", "4.1", "6.1", "6.2", "6.5", "9.1"] },
    { "id": 3, "tasks": ["2.3", "2.4", "2.5", "3.1", "4.2", "4.3", "4.4", "4.5", "6.3", "6.9", "6.14", "6.16"] },
    { "id": 4, "tasks": ["3.2", "3.3", "3.4", "3.5", "3.6", "6.4", "6.6", "6.7", "6.8", "6.12", "6.13", "6.18", "9.2"] },
    { "id": 5, "tasks": ["5", "6.10", "6.11", "6.15", "6.17", "8.1", "8.3", "9.3", "9.4", "9.5", "10.1", "10.2"] },
    { "id": 6, "tasks": ["7", "8.2", "8.4", "8.5", "8.6", "8.7", "8.8", "8.9", "9.6", "10.3", "10.4", "10.5", "10.6"] },
    { "id": 7, "tasks": ["8.10", "8.11", "10.7", "12.1"] },
    { "id": 8, "tasks": ["11", "12.2"] },
    { "id": 9, "tasks": ["12.3"] },
    { "id": 10, "tasks": ["12.4"] }
  ]
}
```
