# Requirements Document

## Introduction

Intent Flow is an Atlassian Forge app that infers a user's implicit, unstated intent from their recent Jira and Confluence actions and proactively suggests next steps. It is one project submitted to two hackathons: the Fireworks Ultra-fast Buildathon (deadline Sunday Dec 20, 2026, 11:59 PM PST, which is Mon Dec 21, 2026, 07:59 UTC; built with Fireworks Nexus, showcasing low latency) and Atlassian Codegeist 2026 (deadline Tue Dec 22, 2026, 12:00 PM PST, Forge app with a Rovo agent, Teamwork Graph and MCP bonus tracks).

The build window is 4 to 6 days, so the scope is a single behavioral loop: detecting that a user is preparing to split a Jira epic or is facing an unacknowledged blocker. Bitbucket handoff and the onboarding copilot are out of scope. Inference combines event-window features with a fast Fireworks LLM that returns an intent, a confidence, evidence and suggested actions. No models are trained. The backend runs entirely on Forge: Forge storage for state and Forge fetch for Fireworks calls under a declared egress permission. Forge Remote is not used. Because a fresh install has no history, the demo relies on seeded and replayed activity.

The Buildathon rules require meaningful use of Fireworks Nexus on the project, and the Nexus CLI does not support Kiro. The specs are therefore authored in Kiro, and the implementation is carried out in Claude Code connected through Nexus (`nexus claude`, Nexus Auto). Two Fireworks usages exist and are kept separate: the Nexus coding-agent usage during the build, and the Fireworks_API inference calls made by the running Forge app.

## Glossary

- **Intent_Flow**: The Forge app described by this document.
- **Event_Capture**: The Intent_Flow component that receives Forge product event triggers and records them.
- **Activity_Store**: The Forge storage area that holds Activity_Events, Intent_Hypotheses, consent records and Applied_Action logs.
- **Activity_Event**: A normalized record of one user action, containing user account ID, action type, artifact key, artifact type, timestamp and a short text excerpt.
- **Event_Window**: The most recent Activity_Events of one user related to one Jira epic, limited to the last 20 events or the last 7 days, whichever yields fewer events.
- **Feature_Extractor**: The Intent_Flow component that converts an Event_Window into Window_Features.
- **Window_Features**: A structured summary of an Event_Window: counts per action type, time gaps between events, count of status transitions delayed beyond 3 days, count of comments on child issues, and count of edits to linked Confluence pages.
- **Inference_Engine**: The Intent_Flow component that builds the prompt, calls the Fireworks_API and validates the response.
- **Fireworks_API**: The external Fireworks AI chat-completions service called through Forge fetch.
- **Intent_Hypothesis**: The validated output of the Inference_Engine, containing an intent label, a confidence between 0.0 and 1.0, a list of Evidence_Items, a list of Suggested_Actions and a measured latency in milliseconds.
- **Evidence_Item**: A reference to one Activity_Event, with a one-sentence explanation of how that event supports the intent.
- **Suggested_Action**: A proposed Jira change that the user can apply with one click. Supported types are: create child issues, add an issue link, and add a comment.
- **Applied_Action**: A Suggested_Action that the user confirmed and that Intent_Flow executed.
- **Issue_Panel**: The Forge Jira issue panel module that displays the Intent_Hypothesis for the current issue.
- **Rovo_Agent**: The Rovo agent module of Intent_Flow that answers questions about what the user is probably trying to do.
- **MCP_Tool**: The Rovo action exposed through the Atlassian MCP integration that returns an Intent_Hypothesis.
- **Teamwork_Graph_Client**: The Intent_Flow component that reads related artifacts of an issue from the Teamwork Graph API.
- **Consent_Record**: A stored per-user flag indicating whether the user opted in to activity tracking.
- **Seed_Dataset**: A bundled, deterministic set of Activity_Events used to demonstrate the app without prior activity.
- **Replay_Command**: The Intent_Flow operation that loads the Seed_Dataset into the Activity_Store for the invoking user.
- **Confidence_Threshold**: The minimum confidence for displaying an Intent_Hypothesis, set to 0.6.
- **Latency_Budget**: The target of 1500 ms for the time from inference request to a validated Intent_Hypothesis.
- **Nexus**: Fireworks Nexus, the Fireworks service and CLI that routes coding-agent requests to Fireworks-hosted models and records per-account model usage on a dashboard.
- **Nexus_Auto**: The Nexus model option that selects the Fireworks-hosted model automatically for each coding-agent request.
- **Implementation_Harness**: Claude Code started with the command `nexus claude` and connected to Nexus with Nexus_Auto, used to implement Intent_Flow. Specs are authored in Kiro because the Nexus CLI does not support Kiro.
- **Builder**: A person listed as a contributor to the Buildathon submission who has a registered Nexus account.
- **Build_Window**: The period from Dec 14, 2026 to Dec 20, 2026, 11:59 PM PST.
- **Nexus_Usage_Evidence**: A redacted screenshot of the Nexus dashboard of one Builder's registered account that shows the models used and the usage during the Build_Window.
- **Runtime_Inference**: The Fireworks_API calls that the deployed Intent_Flow Forge functions make to produce Intent_Hypotheses. Runtime_Inference is separate from Nexus usage by the Implementation_Harness.
- **Submission_Package**: The set of artifacts submitted to the Buildathon, listed in Requirement 14.

## Requirements

### Requirement 1: User Opt-In and Consent

**User Story:** As a Jira user, I want to explicitly opt in before my activity is tracked, so that I stay in control of my behavioral data.

#### Acceptance Criteria

1. THE Intent_Flow SHALL record no Activity_Event for a user until a Consent_Record with opt-in status exists for that user.
2. WHEN a user opens the Issue_Panel without a Consent_Record, THE Issue_Panel SHALL display a consent prompt that states which action types are recorded, where the data is stored, and that excerpts are sent to the Fireworks_API.
3. WHEN a user selects the opt-in control, THE Intent_Flow SHALL store a Consent_Record with opt-in status and a timestamp.
4. WHEN a user selects the opt-out control, THE Intent_Flow SHALL store a Consent_Record with opt-out status and delete all Activity_Events and Intent_Hypotheses of that user from the Activity_Store within 5 seconds.
5. WHILE a user has opt-out status or no Consent_Record, THE Inference_Engine SHALL send no data of that user to the Fireworks_API.

### Requirement 2: Activity Event Capture

**User Story:** As a Jira user, I want my relevant Jira and Confluence actions recorded as events, so that Intent Flow can learn what I am working toward.

#### Acceptance Criteria

1. WHEN a Forge trigger reports an issue update, issue comment, issue transition, or Confluence page update by a user with opt-in status, THE Event_Capture SHALL store one Activity_Event in the Activity_Store.
2. THE Event_Capture SHALL truncate each text excerpt in an Activity_Event to a maximum of 280 characters.
3. WHEN the Activity_Store holds more than 200 Activity_Events for one user, THE Event_Capture SHALL delete the oldest Activity_Events until 200 remain.
4. WHEN a Forge trigger delivers an event with an identical user account ID, action type, artifact key and timestamp as a stored Activity_Event, THE Event_Capture SHALL store no additional Activity_Event.
5. IF the Activity_Store write fails, THEN THE Event_Capture SHALL log the error with the event identifier and finish handling the trigger without raising an unhandled exception.

### Requirement 3: Event Window Feature Extraction

**User Story:** As a developer, I want the behavior history condensed into structured features, so that the LLM receives a compact, deterministic input.

#### Acceptance Criteria

1. WHEN an inference is requested for a user and an epic, THE Feature_Extractor SHALL build the Event_Window from that user's Activity_Events related to the epic or its child issues.
2. THE Feature_Extractor SHALL produce Window_Features containing counts per action type, time gaps between consecutive events, the count of delayed status transitions, the count of comments on child issues, and the count of edits to linked Confluence pages.
3. THE Feature_Extractor SHALL produce identical Window_Features for identical Event_Windows.
4. WHEN the Event_Window contains fewer than 3 Activity_Events, THE Feature_Extractor SHALL mark the Window_Features as insufficient.
5. FOR ALL valid Window_Features, serializing to JSON then parsing then serializing SHALL produce identical JSON (round-trip property).

### Requirement 4: Related Context via Teamwork Graph

**User Story:** As a Jira user, I want Intent Flow to consider artifacts linked to my epic, so that suggestions reflect the broader context.

#### Acceptance Criteria

1. WHEN an inference is requested for an epic, THE Teamwork_Graph_Client SHALL retrieve the linked Confluence pages and related Jira issues of that epic through the Teamwork Graph API.
2. THE Inference_Engine SHALL include the titles of retrieved related artifacts in the prompt, limited to the 10 most recently updated artifacts.
3. IF the Teamwork Graph API returns an error or an empty result, THEN THE Inference_Engine SHALL continue inference using only the Window_Features and flag the Intent_Hypothesis as lacking graph context.

### Requirement 5: Intent Inference with Fireworks

**User Story:** As a Jira user, I want a fast, explainable guess of what I am trying to do, so that I receive useful help without writing a prompt.

#### Acceptance Criteria

1. WHEN an inference is requested and the Window_Features are not insufficient, THE Inference_Engine SHALL send the Window_Features, the Evidence candidates and the related artifact titles to the Fireworks_API in one request.
2. THE Inference_Engine SHALL request a structured JSON response containing an intent label, a confidence, Evidence_Items and Suggested_Actions.
3. WHEN the Fireworks_API responds, THE Inference_Engine SHALL validate that the confidence lies between 0.0 and 1.0, that each Evidence_Item references an Activity_Event in the Event_Window, and that each Suggested_Action has a supported type.
4. IF the Fireworks_API response fails validation, THEN THE Inference_Engine SHALL discard the response and retry once, and return an error result when the retry also fails validation.
5. IF the Fireworks_API does not respond within 5 seconds or returns an error status, THEN THE Inference_Engine SHALL return an error result that names the failure category (timeout, rate limit, or server error).
6. THE Inference_Engine SHALL measure the elapsed time from the start of the inference request to the validated Intent_Hypothesis and store that value in milliseconds in the Intent_Hypothesis.
7. WHEN the Window_Features are insufficient, THE Inference_Engine SHALL return a result stating that more activity is needed and SHALL send no request to the Fireworks_API.
8. THE Inference_Engine SHALL store each validated Intent_Hypothesis in the Activity_Store with its creation timestamp.
9. FOR ALL valid Intent_Hypotheses, serializing to JSON then parsing then serializing SHALL produce an equivalent Intent_Hypothesis (round-trip property).

### Requirement 6: Fireworks Egress and Secrets

**User Story:** As an app administrator, I want the Fireworks connection declared and the API key protected, so that the app passes Forge review and does not leak credentials.

#### Acceptance Criteria

1. THE Intent_Flow SHALL declare the Fireworks_API domain as an external fetch permission in the Forge manifest.
2. THE Intent_Flow SHALL read the Fireworks API key from a Forge encrypted environment variable.
3. THE Intent_Flow SHALL exclude the Fireworks API key from source code, logs, Activity_Store content and responses to the UI.
4. THE Intent_Flow SHALL run all backend logic in Forge functions and Forge storage and SHALL use no Forge Remote service.

### Requirement 7: Jira Issue Panel

**User Story:** As a Jira user, I want to see the inferred intent on my epic, so that I can quickly decide whether to act on it.

#### Acceptance Criteria

1. WHEN a user with opt-in status opens an epic that has a stored Intent_Hypothesis with confidence at or above the Confidence_Threshold, THE Issue_Panel SHALL display the intent label, the confidence as a percentage, and the Suggested_Actions.
2. WHEN a user with opt-in status opens an epic without a stored Intent_Hypothesis, THE Issue_Panel SHALL request an inference and display a loading indicator until the result arrives.
3. THE Issue_Panel SHALL display a "Why I think this" section listing each Evidence_Item with its action type, artifact key, timestamp and explanation.
4. THE Issue_Panel SHALL display the measured latency in milliseconds of the most recent inference, and SHALL mark the value as within or above the Latency_Budget.
5. WHEN the Intent_Hypothesis has a confidence below the Confidence_Threshold, THE Issue_Panel SHALL display a message that no confident intent was detected and SHALL hide the Suggested_Actions.
6. IF an inference returns an error result, THEN THE Issue_Panel SHALL display the failure category and a retry control.
7. WHEN a user selects the refresh control, THE Issue_Panel SHALL request a new inference and replace the displayed Intent_Hypothesis with the result.
8. WHEN the Intent_Hypothesis was flagged as lacking graph context, THE Issue_Panel SHALL display a notice that related Confluence and Jira context was unavailable.

### Requirement 8: One-Click Apply Action

**User Story:** As a Jira user, I want to apply a suggested next step with one click, so that I save the manual work.

#### Acceptance Criteria

1. WHEN a user selects the apply control of a Suggested_Action, THE Intent_Flow SHALL show a confirmation that lists the exact Jira changes before executing them.
2. WHEN the user confirms, THE Intent_Flow SHALL execute the Suggested_Action using the Jira REST API with the permissions of the invoking user.
3. WHEN a Suggested_Action of type create child issues is executed, THE Intent_Flow SHALL create each proposed issue under the epic with the proposed summary.
4. WHEN a Suggested_Action completes, THE Intent_Flow SHALL store an Applied_Action record with the user account ID, action type, created or changed issue keys and timestamp, and SHALL display the resulting issue keys in the Issue_Panel.
5. IF the Jira REST API rejects a change, THEN THE Intent_Flow SHALL display the rejection reason and SHALL keep the Suggested_Action available for retry.
6. WHEN a user selects the apply control of a Suggested_Action that already has an Applied_Action record for the same Intent_Hypothesis, THE Intent_Flow SHALL show the earlier result and execute no second change.

### Requirement 9: Rovo Agent

**User Story:** As a Jira user, I want to ask a Rovo agent what I am probably trying to do, so that I can get the answer in conversation.

#### Acceptance Criteria

1. THE Rovo_Agent SHALL accept the question "what am I probably trying to do" and equivalent phrasings, with an optional epic key.
2. WHEN a user with opt-in status asks the Rovo_Agent, THE Rovo_Agent SHALL return the intent label, the confidence, the top 3 Evidence_Items and the Suggested_Actions of the most recent Intent_Hypothesis for the named epic, or for the epic most recently active for that user when no epic key is given.
3. WHEN no stored Intent_Hypothesis exists for the selected epic, THE Rovo_Agent SHALL request an inference and return its result.
4. IF the user has no Consent_Record with opt-in status, THEN THE Rovo_Agent SHALL reply that opt-in is required and describe how to opt in.
5. THE Rovo_Agent SHALL perform no Jira change; WHEN the user asks the Rovo_Agent to apply a Suggested_Action, THE Rovo_Agent SHALL direct the user to the Issue_Panel.

### Requirement 10: MCP Exposure

**User Story:** As a developer using Atlassian MCP clients, I want to query inferred intent through an MCP tool, so that external agents can use it.

#### Acceptance Criteria

1. THE Intent_Flow SHALL expose the MCP_Tool that accepts an epic key and returns the Intent_Hypothesis as JSON.
2. WHEN the MCP_Tool is invoked for a user with opt-in status, THE MCP_Tool SHALL return the same Intent_Hypothesis structure that the Issue_Panel displays.
3. IF the MCP_Tool is invoked for a user without opt-in status, THEN THE MCP_Tool SHALL return an error that states opt-in is required.

### Requirement 11: Seeded and Replayed Demo Activity

**User Story:** As a hackathon judge, I want the app to show a meaningful result right after install, so that I can evaluate it without waiting for real activity.

#### Acceptance Criteria

1. THE Intent_Flow SHALL include a Seed_Dataset containing at least 12 Activity_Events that depict a user preparing to split one epic.
2. WHEN a user with opt-in status invokes the Replay_Command, THE Intent_Flow SHALL write the Seed_Dataset into the Activity_Store with timestamps shifted so that the newest event is the current time.
3. WHEN the Replay_Command is invoked twice, THE Intent_Flow SHALL leave the Activity_Store with exactly one copy of the Seed_Dataset events.
4. WHEN the Replay_Command is invoked, THE Intent_Flow SHALL mark the replayed Activity_Events as seeded, and THE Issue_Panel SHALL display a "Demo data" label next to Evidence_Items that reference seeded events.
5. WHEN the Replay_Command is invoked with a timing option, THE Intent_Flow SHALL write the Seed_Dataset events one at a time with a delay between them, so that the demo video shows the Intent_Hypothesis updating live.
6. IF the Replay_Command is invoked by a user without opt-in status, THEN THE Intent_Flow SHALL write no events and SHALL display that opt-in is required.

### Requirement 12: Latency Showcase

**User Story:** As a Fireworks Buildathon judge, I want to see how fast inference is, so that I can judge the speed of the experience.

#### Acceptance Criteria

1. THE Intent_Flow SHALL select a Fireworks-hosted model for inference that is configurable by one environment variable.
2. WHEN a validated Intent_Hypothesis is returned, THE Inference_Engine SHALL record the Fireworks_API call duration and the total inference duration as separate values in milliseconds.
3. THE Issue_Panel SHALL display both the Fireworks_API call duration and the total inference duration.
4. WHILE the Issue_Panel waits for an inference, THE Issue_Panel SHALL display an elapsed-time counter that updates at least every 100 ms.
5. THE Inference_Engine SHALL limit the prompt to 2000 input tokens by truncating the oldest Evidence candidates first.

### Requirement 13: Observability and Error Logging

**User Story:** As a developer, I want inference runs logged without sensitive content, so that I can debug the demo and protect user data.

#### Acceptance Criteria

1. WHEN an inference completes or fails, THE Inference_Engine SHALL write a log line containing the user account ID hash, epic key, outcome, and durations.
2. THE Intent_Flow SHALL exclude Activity_Event text excerpts and the Fireworks API key from log output.

### Requirement 14: Submission Deliverables

**User Story:** As the project owner, I want the submission artifacts defined, so that both hackathon entries are complete before their deadlines.

#### Acceptance Criteria

1. THE Intent_Flow SHALL be deployed to a Forge development or production environment and installable on an Atlassian cloud site through a public installation link.
2. THE Intent_Flow source code SHALL be published in a public GitHub repository whose README describes the single behavioral loop, the architecture, the setup steps, the Nexus usage, and the Replay_Command usage.
3. THE Submission_Package SHALL include a project overview that names the intended user, the problem, and the approach.
4. THE Submission_Package SHALL list every Builder, the Buildathon track, the coding agent (Claude Code), and the Nexus model option (Nexus_Auto).
5. THE Submission_Package SHALL include one Nexus_Usage_Evidence screenshot from each Builder's registered Nexus account.
6. THE Submission_Package SHALL contain Nexus_Usage_Evidence screenshots that show no credentials, API keys, or private prompts.
7. THE Submission_Package SHALL include a note that states how the Nexus activity in the Nexus_Usage_Evidence connects to the implementation of Intent_Flow.
8. THE Submission_Package SHALL include a demo video under 5 minutes that shows a real run of Intent_Flow (opt-in, replayed activity, the Issue_Panel with evidence and latency, the one-click apply action, and a Rovo_Agent question) and shows one specific use of Nexus during the build.
9. THE Submission_Package SHALL disclose material AI assistance, including that the specs were authored in Kiro and the implementation was produced with Claude Code through Nexus.
10. THE Intent_Flow repository SHALL contain a written explanation that maps features to the Fireworks Buildathon criteria (Nexus build, low-latency interaction) and to the Codegeist bonus tracks (Rovo agent, Teamwork Graph, MCP).
11. THE Submission_Package SHALL describe Runtime_Inference and Nexus usage as separate usages and SHALL cite neither as evidence of the other.
12. THE Intent_Flow SHALL be ready for the Fireworks Buildathon submission by Sunday Dec 20, 2026, 11:59 PM PST (Mon Dec 21, 2026, 07:59 UTC) and for the Codegeist submission by Tue Dec 22, 2026, 12:00 PM PST.

### Requirement 15: Scope Boundaries

**User Story:** As the project owner, I want the scope fixed to one loop, so that the project is finishable in 4 to 6 days.

#### Acceptance Criteria

1. THE Intent_Flow SHALL infer intents only for the epic-splitting and unacknowledged-blocker loop on Jira epics.
2. THE Intent_Flow SHALL train no machine learning model and SHALL use Window_Features plus the Fireworks_API for inference.
3. THE Intent_Flow SHALL include no Bitbucket integration and no onboarding copilot.

### Requirement 16: Nexus-Connected Implementation

**User Story:** As a Buildathon participant, I want the implementation carried out through the Nexus-connected harness during the Build_Window, so that the build qualifies as meaningful Nexus use and can be verified.

#### Acceptance Criteria

1. THE Builder SHALL carry out the implementation of Intent_Flow code in the Implementation_Harness.
2. THE Builder SHALL author the specs in Kiro and make no code changes in Kiro.
3. THE Intent_Flow repository SHALL contain no commit that precedes Dec 14, 2026, 00:00 PST.
4. WHEN a Builder commits implementation code, THE Builder SHALL make the commit during a period in which that Builder's Nexus account recorded usage in the Build_Window.
5. THE Intent_Flow repository SHALL contain a build log that records, for each work session, the date, the Builder, and the Implementation_Harness command used.
6. THE Submission_Package SHALL provide, for each Builder, the Nexus account identifier and the dates of Nexus usage in the Build_Window, so that the usage can be matched to the commit dates in the Intent_Flow repository.
7. THE Intent_Flow Forge manifest and source code SHALL use the Fireworks_API credentials and model configuration of Runtime_Inference only, and SHALL contain no Nexus credentials.
8. IF a Builder's Nexus_Usage_Evidence shows no usage in the Build_Window, THEN THE Submission_Package SHALL omit that Builder from the list of Builders.
