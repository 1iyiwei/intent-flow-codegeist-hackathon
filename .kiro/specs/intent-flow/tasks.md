# Implementation Plan: Intent Flow

## Overview

Implementation is TypeScript on Atlassian Forge, tested with Vitest and fast-check. All implementation work is done in Claude Code started with `nexus claude` (Requirement 16.1), not in Kiro. Property tests use in-memory fakes for storage, Fireworks fetch, Jira and Teamwork Graph, and run at least 100 iterations each. Tasks marked `*` are optional and can be skipped to save time; the required tasks alone produce a working, submittable app.

## Tasks

- [ ] 1. Set up the project and process scaffolding
  - [ ] 1.1 Create the Forge app scaffold in TypeScript
    - Run `nexus login` and `nexus claude` first, and work only from that session
    - Initialize the Forge app with placeholder modules for the Jira issue panel, Rovo agent, MCP action and product triggers
    - Configure Vitest and fast-check with a 100-iteration default
    - Declare no Forge Remote module and add no Bitbucket or onboarding code
    - _Requirements: 6.4, 15.1, 15.3, 16.1_
  - [ ] 1.2 Declare the Fireworks egress permission and configuration
    - Add the Fireworks API domain as an external fetch permission in the manifest
    - Read the API key from the encrypted environment variable `FIREWORKS_API_KEY` and the model name from `FIREWORKS_MODEL`
    - Add no Nexus credentials anywhere in the repository
    - _Requirements: 6.1, 6.2, 12.1, 16.7_
  - [ ] 1.3 Add the build log and README skeleton
    - Create `BUILD_LOG.md` with columns date, builder and harness command, and add the first session entry
    - Create a README skeleton with sections for the single loop, architecture, setup, Nexus usage and Replay_Command usage
    - _Requirements: 14.2, 16.5_

- [ ] 2. Implement shared types, storage and the Consent Manager
  - [ ] 2.1 Define shared types and the storage adapter
    - Define `ActivityEvent`, `WindowFeatures`, `IntentHypothesis`, `EvidenceItem`, `SuggestedAction`, `ConsentRecord` and `AppliedAction` as plain JSON-serializable types with ISO 8601 string timestamps
    - Implement a storage interface with a Forge `kvs` adapter and an in-memory fake for tests
    - _Requirements: 3.5, 5.9_
  - [ ] 2.2 Implement the Consent Manager
    - Implement `getConsent`, `isOptedIn`, `optIn` and `optOut`
    - `optOut` writes the opt-out record, then deletes only that user's events and hypotheses, and completes within 5 seconds
    - Keep the consent prompt text as one constant that states recorded action types, storage location and that excerpts go to the Fireworks API
    - _Requirements: 1.1, 1.2, 1.3, 1.4_
  - [ ]* 2.3 Write property test for opt-out erasure
    - **Property 3: Opt-out erases user data**
    - **Validates: Requirements 1.4**
  - [ ]* 2.4 Write unit tests for the opt-in path and prompt content
    - Cover the stored opt-in record with timestamp and the consent prompt wording
    - _Requirements: 1.2, 1.3_

- [ ] 3. Implement Event Capture
  - [ ] 3.1 Implement trigger handlers and event storage
    - Register triggers for issue updated, commented, transitioned and Confluence page updated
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
    - Use a failing storage mock and assert that the error is logged and nothing is thrown
    - _Requirements: 2.5_

- [ ] 4. Implement the Feature Extractor
  - [ ] 4.1 Implement `buildEventWindow` and `extractWindowFeatures`
    - Select events related to the epic or its child issues, limited to the last 20 events or last 7 days, whichever yields fewer
    - Compute counts per action type, time gaps, delayed transitions (more than 3 days), child-issue comments and linked page edits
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
    - _Requirements: 4.1, 4.3_
  - [ ] 6.2 Implement the provider seam and `FireworksProvider`
    - Define `InferenceProvider` and `ProviderOutcome`
    - Implement `FireworksProvider` with Forge `fetch`, a 5-second timeout and a structured JSON response request
    - Implement `categorizeFailure` mapping timeout, rate limit and server errors
    - _Requirements: 5.2, 5.5, 6.2, 6.3, 12.1_
  - [ ] 6.3 Implement prompt building and truncation
    - Include Window_Features, evidence candidates and the titles of the 10 most recently updated related artifacts in one request
    - Truncate evidence candidates oldest-first to stay within 2000 input tokens
    - _Requirements: 4.2, 5.1, 12.5_
  - [ ] 6.4 Implement validation, retry and `requestInference`
    - Check consent before any Fireworks call, and return `insufficient_data` without calling Fireworks when features are insufficient
    - Validate confidence range, evidence references and action types, retry once on invalid output, and return `validation_failed` if the retry also fails
    - Record the Fireworks call duration and total duration separately, set `lacksGraphContext`, and store each validated hypothesis with its creation time
    - _Requirements: 1.5, 3.4, 4.3, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 12.2_
  - [ ] 6.5 Implement redacted logging
    - Log a hashed user identifier, epic key, outcome and durations
    - Never log activity excerpts or the API key
    - _Requirements: 6.3, 13.1, 13.2_
  - [ ]* 6.6 Write property test for related artifact selection
    - **Property 10: Related artifact selection is bounded and most-recent**
    - **Validates: Requirements 4.2**
  - [ ]* 6.7 Write property test for response validation
    - **Property 11: Fireworks response validation accepts only well-formed hypotheses**
    - **Validates: Requirements 5.3**
  - [ ]* 6.8 Write property test for the single retry
    - **Property 12: Invalid response triggers exactly one retry**
    - **Validates: Requirements 5.4**
  - [ ]* 6.9 Write property test for failure categorization
    - **Property 13: Failure categorization is total and stable**
    - **Validates: Requirements 5.5**
  - [ ]* 6.10 Write property test for insufficient features
    - **Property 14: Insufficient features never call Fireworks**
    - **Validates: Requirements 3.4, 5.7**
  - [ ]* 6.11 Write property test for the Intent_Hypothesis round trip
    - **Property 15: Intent_Hypothesis JSON round trip**
    - **Validates: Requirements 5.9**
  - [ ]* 6.12 Write property test for API key secrecy
    - **Property 16: API key never appears in observable output**
    - **Validates: Requirements 6.3**
  - [ ]* 6.13 Write property test for prompt truncation
    - **Property 29: Prompt truncation respects the token budget and drops oldest first**
    - **Validates: Requirements 12.5**
  - [ ]* 6.14 Write property test for log redaction
    - **Property 30: Inference log lines are structurally complete and redacted**
    - **Validates: Requirements 13.1, 13.2, 6.3**
  - [ ]* 6.15 Write property test for the opt-in gate on Fireworks calls
    - **Property 2: No Fireworks call without opt-in**
    - **Validates: Requirements 1.5**
  - [ ]* 6.16 Write unit tests for the engine
    - Cover the Teamwork Graph client with a mocked HTTP client, prompt contents, fake-clock duration measurement, hypothesis storage and the manifest checks for egress, encrypted key and no Forge Remote
    - _Requirements: 4.1, 5.1, 5.2, 5.6, 5.8, 6.1, 6.2, 6.4, 12.1, 12.2_

- [ ] 7. Checkpoint: inference path
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 8. Implement the Issue Panel and one-click apply
  - [ ] 8.1 Implement `renderPanelState`
    - Produce view models for the consent prompt, loading, confident, low-confidence and error states
    - Hide suggested actions entirely below the 0.6 threshold, mark latency within or above the 1500 ms budget, show both durations, and mark seeded evidence as demo data
    - _Requirements: 7.1, 7.3, 7.4, 7.5, 7.8, 11.4, 12.3_
  - [ ] 8.2 Build the Issue Panel UI and resolvers
    - Render consent prompt, loading with an elapsed-time counter updating at least every 100 ms, the "Why I think this" section, error category with retry, refresh, and the graph-context notice
    - Wire opt-in, opt-out, inference, refresh, apply and the replay command (normal and timed) to resolvers and panel controls
    - _Requirements: 1.2, 1.3, 1.4, 7.2, 7.6, 7.7, 12.4_
  - [ ] 8.3 Implement the apply flow
    - Build a confirmation that lists the exact Jira changes, execute create child issues, add issue link and add comment with the invoking user's permissions, and store an `Applied_Action` with issue keys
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
    - **Validates: Requirements 7.5**
  - [ ]* 8.7 Write property test for latency rendering
    - **Property 20: Latency rendering reflects the budget**
    - **Validates: Requirements 7.4, 12.3**
  - [ ]* 8.8 Write property test for the apply confirmation
    - **Property 21: Apply confirmation reflects the exact action**
    - **Validates: Requirements 8.1**
  - [ ]* 8.9 Write property test for child issue creation
    - **Property 22: Creating child issues produces one issue per summary under the epic**
    - **Validates: Requirements 8.3**
  - [ ]* 8.10 Write property test for apply idempotency
    - **Property 23: Re-applying an already-applied action is a no-op**
    - **Validates: Requirements 8.6**
  - [ ]* 8.11 Write unit tests for panel flows and apply wiring
    - Cover loading, error category and retry, refresh, graph-context notice, one stored `Applied_Action` per action type, and Jira REST execution against a mocked client
    - _Requirements: 7.2, 7.6, 7.7, 7.8, 8.2, 8.4, 8.5_

- [ ] 9. Implement the seeded demo and Replay Command
  - [ ] 9.1 Create the Seed_Dataset
    - Write at least 12 deterministic events that show a user preparing to split one epic
    - _Requirements: 11.1_
  - [ ] 9.2 Implement `replaySeedDataset`
    - Shift timestamps so the newest event equals the current time, preserving gaps
    - Tag events `seeded`, delete earlier seeded events first so repeats leave one copy, and support a timed mode that writes events one at a time with a delay
    - Write nothing and report that opt-in is required when the user has not opted in
    - _Requirements: 11.2, 11.3, 11.4, 11.5, 11.6_
  - [ ]* 9.3 Write property test for timestamp shifting
    - **Property 27: Replay timestamp shift preserves relative spacing**
    - **Validates: Requirements 11.2**
  - [ ]* 9.4 Write property test for replay idempotence
    - **Property 28: Replay is idempotent**
    - **Validates: Requirements 11.3**
  - [ ]* 9.5 Write unit tests for the seed data and timed replay
    - Cover the 12-event minimum, timed sequencing with short injected delays, and the blocked replay without opt-in
    - _Requirements: 11.1, 11.5, 11.6_

- [ ] 10. Implement the Rovo agent and MCP tool
  - [ ] 10.1 Implement the Rovo agent
    - Accept the question and equivalent phrasings with an optional epic key
    - Return label, confidence, top 3 evidence items and actions for the named epic, or the most recently active epic when none is named
    - Request an inference when none is stored, reply that opt-in is required when it is missing, and redirect apply requests to the Issue Panel without any Jira change
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5_
  - [ ] 10.2 Implement the MCP tool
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
  - [ ]* 10.6 Write unit tests for phrasing and MCP shape
    - Cover the phrasing table, the no-stored-hypothesis path and the MCP output shape
    - _Requirements: 9.1, 9.3, 10.1_

- [ ] 11. Checkpoint: full app behavior
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 12. Prepare the submissions
  - [ ] 12.1 Deploy and make the app installable
    - Deploy to a Forge environment, install on a cloud site and produce the public installation link
    - Run the replay in timed mode and rehearse the demo flow end to end
    - _Requirements: 14.1_
  - [ ] 12.2 Complete the README and feature mapping
    - Describe the loop, architecture, setup, Nexus usage and Replay_Command usage
    - Map features to the Fireworks criteria and the Codegeist bonus tracks, and state that runtime inference and Nexus build usage are separate
    - _Requirements: 14.2, 14.10, 14.11_
  - [ ] 12.3 Assemble the Submission_Package
    - Write the project overview, builder and track list with Claude Code and Nexus Auto, redacted Nexus usage screenshots, the Nexus connection note, the AI-assistance disclosure including Kiro-authored specs, and per-builder account identifiers with usage dates
    - Omit any builder with no usage in the build window, record the demo video under 5 minutes, and confirm both deadlines
    - _Requirements: 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9, 14.12, 16.4, 16.6, 16.8_
  - [ ] 12.4 Final checkpoint
    - Check the repository against the submission checklist and confirm the first commit is not earlier than Dec 14, 2026
    - _Requirements: 16.3_

## Notes

- Tasks marked `*` are optional. Skipping them leaves the app complete but untested by property tests.
- Each property test task maps to exactly one design property, and runs against in-memory fakes with no real network calls.
- Requirements 14, 15 and 16 are process requirements. They are verified by the checklist in tasks 12.3 and 12.4, not by automated tests.
- If the Discord answer says runtime Fireworks calls are not covered, change Requirements 5, 6 and 12 and the consent text before task 6.2. The `InferenceProvider` seam keeps that change small.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "2.1"] },
    { "id": 2, "tasks": ["2.2", "4.1", "6.1", "6.2", "6.5", "9.1"] },
    { "id": 3, "tasks": ["2.3", "2.4", "3.1", "4.2", "4.3", "4.4", "4.5", "6.3", "6.9", "6.14"] },
    { "id": 4, "tasks": ["3.2", "3.3", "3.4", "3.5", "6.4", "6.6", "6.13", "9.2"] },
    { "id": 5, "tasks": ["5", "6.7", "6.8", "6.10", "6.11", "6.12", "6.15", "6.16", "8.1", "8.3", "9.3", "9.4", "9.5", "10.1", "10.2"] },
    { "id": 6, "tasks": ["7", "8.2", "8.4", "8.5", "8.6", "8.7", "8.8", "8.9", "8.10", "10.3", "10.4", "10.5", "10.6"] },
    { "id": 7, "tasks": ["8.11", "12.1"] },
    { "id": 8, "tasks": ["11", "12.2"] },
    { "id": 9, "tasks": ["12.3"] },
    { "id": 10, "tasks": ["12.4"] }
  ]
}
```
