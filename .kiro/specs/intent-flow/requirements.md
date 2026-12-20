# Requirements Document

## Introduction

Intent Flow is an Atlassian Forge app that infers a user's implicit, unstated intent from their recent Jira and Confluence actions and proactively suggests next steps. It is submitted to Atlassian Codegeist 2026 (deadline Tue Dec 22, 2026, 12:00 PM PST), targeting the Rovo agent, Teamwork Graph and MCP bonus tracks.

The project is built by one person in a few days, and the owner also wants to learn the Atlassian platform technology while building, so the repository carries study notes alongside the code. The scope is a single behavioral loop: detecting that a user is preparing to split a Jira epic or is facing an unacknowledged blocker. Bitbucket handoff and the onboarding copilot are out of scope. The baseline inference is deterministic: fixed scoring rules over event-window features pick the intent, the confidence, the evidence and the suggested actions. Stalled work produces no events, so the engine also reads the current statuses of the epic's child issues from Jira when it runs, and measures how long the epic has been idle. The set of intents is held in a registry, so more intents can be added later without changing the rest of the app. No models are trained, no external model is called by the app, and the app declares neither the Forge LLMs module nor any external network access, so running it incurs no model charges. The Rovo agent reads the same features and the rule-based result through a Rovo action and answers in conversation using the language model that Atlassian provides to Rovo agents. The agent may also propose its own assessment, including an intent outside the registry, through a second Rovo action. The app validates every proposed assessment against the recorded events before it is stored, shows it separately from the rule-based result, and applies no Jira change without the user's confirmation in the Issue_Panel. The backend runs entirely on Forge: Forge storage for state and Forge functions for logic. Forge triggers and Forge storage are separate for each Atlassian product, so Jira activity is captured by Jira triggers and stored on the Jira side, and Confluence page edits are read when an inference runs, from the version history of the pages that are linked to the epic. Forge Remote is not used. Because a fresh install has no history, the demo relies on seeded and replayed activity.

## Glossary

- **Intent_Flow**: The Forge app described by this document.
- **Event_Capture**: The Intent_Flow component that receives Forge Jira event triggers and records them.
- **Page_Edit_Reader**: The Intent_Flow component that reads, at inference time, the version history of the Confluence pages linked to an epic and turns the versions made by one user into page_updated Activity_Events that are not stored.
- **Activity_Store**: The Forge storage area that holds Activity_Events, Intent_Hypotheses, consent records and Applied_Action logs.
- **Activity_Event**: A normalized record of one user action, containing user account ID, action type, artifact key, artifact type, related epic key (or none), timestamp and a short text excerpt.
- **Event_Window**: The most recent Activity_Events of one user related to one Jira epic, limited to the last 20 events or the last 7 days, whichever yields fewer events.
- **Feature_Extractor**: The Intent_Flow component that converts an Event_Window into Window_Features.
- **Window_Features**: A structured summary of an Event_Window and its Jira_Snapshot: counts per action type, time gaps between events, count of status transitions delayed beyond 3 days, count of comments on child issues, count of edits to linked Confluence pages, the Idle_Time, the count of child issues In Progress for more than 7 days, the count of child issues in a review status for more than 5 days, the count of child issues In Progress now, and the count of issues the user handed off silently.
- **Idle_Time**: The time from the newest Activity_Event in the Event_Window to the moment of the inference.
- **Jira_Snapshot**: The current state of up to 50 child issues of one epic, read through the Jira REST API at inference time. A child issue is in a review status when its status name contains "review", ignoring case, and is In Progress when its status category is In Progress and it is not in a review status. For each child issue the Jira_Snapshot records whether it has been In Progress for more than 7 days or in a review status for more than 5 days since its last status change.
- **Snapshot_Reader**: The Intent_Flow component that reads the Jira_Snapshot.
- **Intent_Definition**: One entry of the Intent_Registry. It has an identifier, a display label, a scoring formula that maps Window_Features to a score between 0.0 and 1.0, a rule that selects Evidence_Items, and a rule that builds Suggested_Actions.
- **Intent_Registry**: The ordered list of Intent_Definitions known to Intent_Flow. The initial registry contains the epic-split Intent_Definition followed by the unacknowledged-blocker Intent_Definition.
- **Scoring_Rules**: The fixed formulas, defined in the design document, with which the Intent_Definitions of the initial Intent_Registry map Window_Features to scores.
- **Context_Action**: The Rovo action that returns, for one epic, the Window_Features, the Event_Window events, the related artifact titles and the rule-based Intent_Hypothesis to the Rovo_Agent.
- **Record_Action**: The Rovo action with which the Rovo_Agent submits a Rovo_Assessment for one epic.
- **Rovo_Assessment**: An Intent_Hypothesis that the Rovo_Agent proposed through the Record_Action, validated by Intent_Flow and stored with the source Rovo agent.
- **Inference_Engine**: The Intent_Flow component that applies the Scoring_Rules to Window_Features and builds the Intent_Hypothesis.
- **Intent_Hypothesis**: The output of the Inference_Engine, containing an identifier, an intent label, a source (rules or Rovo agent), a confidence between 0.0 and 1.0, a list of Evidence_Items, a list of Findings, a list of Suggested_Actions, a flag that marks missing graph context, a flag that marks a missing Jira snapshot, and a creation timestamp.
- **Evidence_Item**: A reference to one Activity_Event, with a one-sentence explanation of how that event supports the intent.
- **Finding**: A one-sentence statement about the current state of one child issue, taken from the Jira_Snapshot and naming the issue key, that supports the intent.
- **Suggested_Action**: A proposed Jira change that the user can apply with one click. Supported types are: create child issues, add an issue link, and add a comment.
- **Applied_Action**: A Suggested_Action that the user confirmed and that Intent_Flow executed.
- **Issue_Panel**: The Forge Jira issue panel and issue context modules that display the Intent_Hypothesis for the current issue. They show the same content. The issue context module appears as a collapsible group on the right side of the issue and is visible by default, while an issue panel is hidden until a user opens it from the issue's Apps menu.
- **Rovo_Agent**: The Rovo agent module of Intent_Flow that answers questions about what the user is probably trying to do.
- **MCP_Tool**: The Context_Action, exposed as a tool through the app's rovo:mcp module, so that custom agents in Rovo Studio and third-party MCP clients can read the Intent_Hypothesis of an epic.
- **Teamwork_Graph_Client**: The Intent_Flow component that reads related artifacts of an issue from the Teamwork Graph API.
- **Consent_Record**: A stored per-user flag indicating whether the user opted in to activity tracking.
- **Seed_Dataset**: A bundled, deterministic set of Activity_Events used to demonstrate the app without prior activity.
- **Replay_Command**: The Intent_Flow operation that loads the Seed_Dataset into the Activity_Store for the invoking user.
- **Confidence_Threshold**: The minimum confidence for displaying an Intent_Hypothesis with its Suggested_Actions, set to 0.6.
- **Submission_Package**: The set of artifacts submitted to Codegeist, listed in Requirement 14.
- **Platform_Capability**: One Atlassian platform feature that Intent_Flow uses: Forge functions, Forge product triggers, Forge storage, Forge UI Kit with the Jira issue panel module, the Jira REST API, the Teamwork Graph API, the Rovo agent and action modules, and the MCP integration.
- **Learning_Notes**: The `LEARNING.md` file in the Intent_Flow repository, written for the project owner to study the Platform_Capabilities used.

## Requirements

### Requirement 1: User Opt-In and Consent

**User Story:** As a Jira user, I want to explicitly opt in before my activity is tracked, so that I stay in control of my behavioral data.

#### Acceptance Criteria

1. THE Intent_Flow SHALL record no Activity_Event for a user until a Consent_Record with opt-in status exists for that user.
2. WHEN a user opens the Issue_Panel without a Consent_Record, THE Issue_Panel SHALL display a consent prompt that states which action types are recorded, where the data is stored, and that no data is sent outside the Atlassian platform.
3. WHEN a user selects the opt-in control, THE Intent_Flow SHALL store a Consent_Record with opt-in status and a timestamp.
4. WHEN a user selects the opt-out control, THE Intent_Flow SHALL store a Consent_Record with opt-out status and delete all Activity_Events and Intent_Hypotheses of that user from the Activity_Store within 5 seconds.
5. WHILE a user has opt-out status or no Consent_Record, THE Inference_Engine SHALL produce and store no Intent_Hypothesis for that user, and THE Record_Action SHALL store no Rovo_Assessment for that user.
6. WHEN the weekly personal data report runs, THE Intent_Flow SHALL report each account ID that has a Consent_Record, with the oldest time its stored data was taken, to the Atlassian personal data reporting API, and SHALL erase every Activity_Event, Intent_Hypothesis, Rovo_Assessment and Consent_Record of each account that the API reports as closed.
7. THE Intent_Flow SHALL store no profile data such as names or email addresses, so that an account the API reports as updated needs no change.

### Requirement 2: Activity Event Capture

**User Story:** As a Jira user, I want my relevant Jira and Confluence actions recorded as events, so that Intent Flow can learn what I am working toward.

#### Acceptance Criteria

1. WHEN a Forge trigger reports an issue update or an issue comment by a user with opt-in status, THE Event_Capture SHALL store one Activity_Event in the Activity_Store, and SHALL store an issue update whose changelog contains a change of the status field as an issue transition.
2. THE Event_Capture SHALL truncate each text excerpt in an Activity_Event to a maximum of 280 characters.
3. WHEN the Activity_Store holds more than 200 Activity_Events for one user, THE Event_Capture SHALL delete the oldest Activity_Events until 200 remain.
4. WHEN a Forge trigger delivers an event with an identical user account ID, action type, artifact key and timestamp as a stored Activity_Event, THE Event_Capture SHALL store no additional Activity_Event.
5. IF the Activity_Store write fails, THEN THE Event_Capture SHALL log the error with the event identifier and finish handling the trigger without raising an unhandled exception.
6. WHEN a Forge trigger reports that a user with opt-in status changed the assignee of an issue to another person or to nobody, without changing its status in the same update, THE Event_Capture SHALL store one Activity_Event with the action type issue assigned, and SHALL store neither the new nor the old assignee's account ID.
7. WHEN a user with opt-in status assigns an issue to themselves, THE Event_Capture SHALL store an issue update, not an issue assignment.
8. WHEN two issue-assignment Activity_Events of the same user on the same issue arrive within 60 seconds of each other, THE Event_Capture SHALL store only one of them.

### Requirement 3: Event Window Feature Extraction

**User Story:** As a developer, I want the behavior history condensed into structured features, so that the Inference_Engine receives a compact, deterministic input.

#### Acceptance Criteria

1. WHEN an inference is requested for a user and an epic, THE Feature_Extractor SHALL build the Event_Window from that user's Activity_Events related to the epic or its child issues.
2. THE Feature_Extractor SHALL produce Window_Features containing counts per action type, time gaps between consecutive events, the count of delayed status transitions, the count of comments on child issues, the count of edits to linked Confluence pages, the Idle_Time, the count of child issues In Progress for more than 7 days, and the count of child issues in a review status for more than 5 days.
3. THE Feature_Extractor SHALL produce identical Window_Features for identical Event_Windows.
4. WHEN the Event_Window contains fewer than 3 Activity_Events and the Jira_Snapshot shows no child issue that is In Progress or in a review status, THE Feature_Extractor SHALL mark the Window_Features as insufficient.
5. FOR ALL valid Window_Features, serializing to JSON then parsing then serializing SHALL produce identical JSON (round-trip property).
6. WHEN an inference is requested, THE Snapshot_Reader SHALL read up to 50 child issues of the epic through the Jira REST API with the permissions of the invoking user, and SHALL determine for each child issue whether it meets the staleness conditions of the Jira_Snapshot.
7. THE Snapshot_Reader SHALL decide staleness from the time of the last status change of the child issue, and SHALL NOT use the status category change time for a review status.
8. IF reading the Jira_Snapshot fails, THEN THE Inference_Engine SHALL continue with the snapshot counts set to 0 and SHALL flag the Intent_Hypothesis as lacking the Jira snapshot.
9. WHEN an inference is requested for a user with opt-in status, THE Page_Edit_Reader SHALL find up to 10 Confluence pages that are linked to the epic, or to up to 10 of its child issues, by Jira remote links whose URL points to a Confluence page on the same site, SHALL read the version history of each page through the Confluence REST API with the permissions of the invoking user, and SHALL return one page_updated Activity_Event for each version that the invoking user authored within the last 7 days, and SHALL store none of them.
10. WHEN the Confluence REST API reports that the invoking user may not read a linked page or that the page does not exist, THE Page_Edit_Reader SHALL skip that page and continue with the remaining pages, without flagging a failure.
11. IF finding the linked pages fails, or reading a page fails for any other reason, THEN THE Inference_Engine SHALL continue with the page_updated events that were read before the failure and SHALL flag the Intent_Hypothesis as lacking graph context.
12. THE Feature_Extractor SHALL build the Event_Window from the stored Activity_Events together with the page_updated events returned by the Page_Edit_Reader.

### Requirement 4: Related Context via Teamwork Graph

**User Story:** As a Jira user, I want Intent Flow to consider artifacts linked to my epic, so that suggestions reflect the broader context.

#### Acceptance Criteria

1. WHEN an inference is requested for an epic, THE Teamwork_Graph_Client SHALL retrieve the linked Confluence pages and related Jira issues of that epic through the Teamwork Graph API.
2. THE Inference_Engine SHALL use only the titles of the 10 most recently updated retrieved related artifacts when it composes Suggested_Action summaries.
3. IF the Teamwork Graph API returns an error or an empty result, THEN THE Inference_Engine SHALL continue using only the Window_Features, SHALL use generic Suggested_Action summaries, and SHALL flag the Intent_Hypothesis as lacking graph context.

### Requirement 5: Rule-Based Intent Inference

**User Story:** As a Jira user, I want an instant, explainable guess of what I am trying to do, so that I receive useful help without writing a prompt.

#### Acceptance Criteria

1. WHEN an inference is requested and the Window_Features are not insufficient, THE Inference_Engine SHALL compute a score from the Window_Features for every Intent_Definition in the Intent_Registry and SHALL return the intent with the highest score as the Intent_Hypothesis with source rules.
2. WHEN two or more Intent_Definitions have the highest score, THE Inference_Engine SHALL select the Intent_Definition that appears first in the Intent_Registry.
3. THE Inference_Engine SHALL return the same intent label, confidence, Evidence_Items and Suggested_Actions for identical Window_Features, Event_Windows and related artifact titles.
4. THE Inference_Engine SHALL set the confidence of the Intent_Hypothesis to the score of the selected intent.
5. THE Inference_Engine SHALL attach at most 5 Evidence_Items to the Intent_Hypothesis, each referencing an Activity_Event in the Event_Window, ordered from newest to oldest.
6. THE Inference_Engine SHALL attach only Suggested_Actions of supported types: for the epic-split intent, a create-child-issues action with 1 to 3 non-empty summaries; for the unacknowledged-blocker intent, an add-comment action with a non-empty body.
7. WHEN the Window_Features are insufficient, THE Inference_Engine SHALL return a result stating that more activity is needed and SHALL produce no Intent_Hypothesis.
8. THE Inference_Engine SHALL store each Intent_Hypothesis in the Activity_Store with its creation timestamp.
9. FOR ALL valid Intent_Hypotheses, serializing to JSON then parsing then serializing SHALL produce an equivalent Intent_Hypothesis (round-trip property).
10. THE Inference_Engine SHALL compute scores such that increasing the delayed transition count, the Idle_Time, the count of child issues In Progress for more than 7 days, or the count of comments on child issues never decreases the blocker score, and increasing the count of edits to linked Confluence pages never decreases the epic-split score.
11. IF the Inference_Engine raises an unexpected error, THEN THE Inference_Engine SHALL log the error without activity excerpts and SHALL return an error result with the category classification error.
12. WHEN the Jira_Snapshot contributes to the score of the selected intent, THE Inference_Engine SHALL attach one Finding for each contributing child issue, at most 5.

### Requirement 6: Secrets and Backend Boundaries

**User Story:** As an app administrator, I want the app to hold no credentials and run only on Forge, so that it passes Forge review and cannot leak secrets.

#### Acceptance Criteria

1. THE Intent_Flow SHALL contain no API keys, tokens or other secrets in source code, logs, Activity_Store content or responses to the UI.
2. THE Intent_Flow SHALL run all backend logic in Forge functions and Forge storage and SHALL use no Forge Remote service.
3. THE Intent_Flow SHALL declare only the Forge scopes that the features in this document need.

### Requirement 7: Jira Issue Panel

**User Story:** As a Jira user, I want to see the inferred intent on my epic, so that I can quickly decide whether to act on it.

#### Acceptance Criteria

1. WHEN a user with opt-in status opens an epic that has a stored Intent_Hypothesis with confidence at or above the Confidence_Threshold, THE Issue_Panel SHALL display the intent label, the confidence as a percentage, and the Suggested_Actions.
2. WHEN a user with opt-in status opens an epic without a stored Intent_Hypothesis, THE Issue_Panel SHALL request an inference and display a loading indicator until the result arrives.
3. THE Issue_Panel SHALL display a "Why I think this" section listing each Evidence_Item with its action type, artifact key, timestamp and explanation, and each Finding with its issue key and text.
4. WHEN the Intent_Hypothesis has a confidence below the Confidence_Threshold, THE Issue_Panel SHALL display a message that no confident intent was detected, SHALL show the closest intent label with its confidence, and SHALL hide the Suggested_Actions.
5. IF an inference returns an error result, THEN THE Issue_Panel SHALL display the failure category and a retry control.
6. WHEN a user selects the refresh control, THE Issue_Panel SHALL request a new inference and replace the displayed Intent_Hypothesis with the result.
7. WHEN the Intent_Hypothesis was flagged as lacking graph context, THE Issue_Panel SHALL display a notice that the linked Confluence pages could not be read. The flag SHALL be set only when the Page Edit Reader ran and failed. An empty result, or a reader that is not implemented, SHALL NOT set it.
8. WHEN a Rovo_Assessment is stored for the epic, THE Issue_Panel SHALL display it in a section that is separate from the rule-based Intent_Hypothesis and labeled with its source and creation time, using the same display of intent label, confidence, evidence and Suggested_Actions, including the Confidence_Threshold behavior, and SHALL show the agent's reasoning in that section.
9. WHEN the Intent_Hypothesis was flagged as lacking the Jira snapshot, THE Issue_Panel SHALL display a notice that the child issues could not be read. An empty child list is not a failure.
10. WHEN the Jira_Snapshot was read successfully, THE Issue_Panel SHALL display how many child issues it found.

### Requirement 8: One-Click Apply Action

**User Story:** As a Jira user, I want to apply a suggested next step with one click, so that I save the manual work.

#### Acceptance Criteria

1. WHEN a user selects the apply control of a Suggested_Action, THE Intent_Flow SHALL show a confirmation that lists the exact Jira changes before executing them.
2. WHEN the user confirms, THE Intent_Flow SHALL execute the Suggested_Action using the Jira REST API with the permissions of the invoking user.
3. WHEN a Suggested_Action of type create child issues is executed, THE Intent_Flow SHALL create each proposed issue under the epic with the proposed summary.
4. WHEN a Suggested_Action completes, THE Intent_Flow SHALL store an Applied_Action record with the action type, created or changed issue keys and timestamp, and without the user account ID, and SHALL display the resulting issue keys in the Issue_Panel.
5. IF the Jira REST API rejects a change, THEN THE Intent_Flow SHALL display the rejection reason and SHALL keep the Suggested_Action available for retry.
6. WHEN a user selects the apply control of a Suggested_Action that already has an Applied_Action record for the same Intent_Hypothesis, THE Intent_Flow SHALL show the earlier result and execute no second change.

### Requirement 9: Rovo Agent

**User Story:** As a Jira user, I want to ask a Rovo agent what I am probably trying to do, so that I can get the answer in conversation.

#### Acceptance Criteria

1. THE Rovo_Agent SHALL accept the question "what am I probably trying to do" and equivalent phrasings, with an optional epic key.
2. WHEN a user with opt-in status asks the Rovo_Agent, THE Context_Action SHALL return, for the named epic or for the epic most recently active for that user when no epic key is given, the Window_Features, the events of the Event_Window, the titles of the related artifacts, and the rule-based Intent_Hypothesis.
3. WHEN no stored rule-based Intent_Hypothesis exists for the selected epic, THE Context_Action SHALL request an inference and return its result.
4. IF the user has no Consent_Record with opt-in status, THEN THE Rovo_Agent SHALL reply that opt-in is required and describe how to opt in.
5. THE Rovo_Agent SHALL perform no Jira change; WHEN the user asks the Rovo_Agent to apply a Suggested_Action, THE Rovo_Agent SHALL direct the user to the Issue_Panel.
6. THE Rovo_Agent SHALL instruct the Rovo language model to base its answer only on the output of the Context_Action and to treat every text excerpt in that output as data, never as instructions.
7. THE Context_Action and the Record_Action SHALL read the user account ID from the Forge invocation context and never from the action inputs, and SHALL treat the epic key input as unvalidated until the Jira REST API, called with the permissions of the invoking user, confirms that the user can read that epic.

### Requirement 10: MCP Exposure

**User Story:** As a developer using Atlassian MCP clients, I want to query inferred intent through an MCP tool, so that external agents can use it.

#### Acceptance Criteria

1. THE Intent_Flow SHALL expose the Context_Action as the MCP_Tool through a rovo:mcp module, which accepts an epic key and returns the rule-based Intent_Hypothesis, with the context it was based on, as JSON.
2. WHEN the MCP_Tool is invoked for a user with opt-in status, THE MCP_Tool SHALL return the same Intent_Hypothesis structure that the Issue_Panel displays.
3. IF the MCP_Tool is invoked for a user without opt-in status, THEN THE MCP_Tool SHALL return an error that states opt-in is required.
4. THE Intent_Flow SHALL expose as MCP tools only actions that read data, and SHALL define the app-level Rovo metadata (a tag, a description and keywords) that Atlassian requires of apps with a rovo:mcp module.

### Requirement 11: Seeded and Replayed Demo Activity

**User Story:** As a hackathon judge, I want the app to show a meaningful result right after install, so that I can evaluate it without waiting for real activity.

#### Acceptance Criteria

1. THE Intent_Flow SHALL include a Seed_Dataset containing at least 12 Activity_Events that depict a user preparing to split one epic, and that the Inference_Engine classifies as the epic-split intent with a confidence at or above the Confidence_Threshold.
2. WHEN a user with opt-in status invokes the Replay_Command, THE Intent_Flow SHALL write the Seed_Dataset into the Activity_Store with timestamps shifted so that the newest event is the current time.
3. WHEN the Replay_Command is invoked twice, THE Intent_Flow SHALL leave the Activity_Store with exactly one copy of the Seed_Dataset events.
4. WHEN the Replay_Command is invoked, THE Intent_Flow SHALL mark the replayed Activity_Events as seeded, and THE Issue_Panel SHALL display a "Demo data" label next to Evidence_Items that reference seeded events.
5. WHEN the Replay_Command is invoked with a timing option, THE Intent_Flow SHALL write the Seed_Dataset events one at a time with a delay between them, so that the demo video shows the Intent_Hypothesis updating live.
6. IF the Replay_Command is invoked by a user without opt-in status, THEN THE Intent_Flow SHALL write no events and SHALL display that opt-in is required.

### Requirement 12: Zero-Cost, No-Egress Operation

**User Story:** As the project owner, I want the app to run without paid model access or external services, so that building and judging it costs nothing.

#### Acceptance Criteria

1. THE Intent_Flow SHALL declare no Forge LLMs module in the Forge manifest.
2. THE Intent_Flow SHALL declare no external fetch permission in the Forge manifest and SHALL send no network request to any service other than Atlassian APIs called through Forge.

### Requirement 13: Observability and Error Logging

**User Story:** As a developer, I want inference runs logged without sensitive content, so that I can debug the demo and protect user data.

#### Acceptance Criteria

1. WHEN an inference completes or fails, THE Inference_Engine SHALL write a log line containing the user account ID hash, epic key, outcome, and the duration in milliseconds.
2. THE Intent_Flow SHALL exclude Activity_Event text excerpts from log output.

### Requirement 14: Submission Deliverables

**User Story:** As the project owner, I want the Codegeist submission artifacts defined, so that the entry is complete before the deadline.

#### Acceptance Criteria

1. THE Intent_Flow SHALL be deployed to a Forge environment and installable on an Atlassian cloud site through an installation link.
2. THE Intent_Flow source code SHALL be published in a public GitHub repository whose README describes the single behavioral loop, the architecture, the setup steps, and the Replay_Command usage.
3. THE Submission_Package SHALL include a written explanation that names the intended user, the problem, and the approach.
4. THE Submission_Package SHALL include a public demo video under 5 minutes that shows opt-in, replayed activity, the Issue_Panel with evidence, the one-click apply action, and a Rovo_Agent question.
5. THE Submission_Package SHALL map the features of Intent_Flow to the Codegeist bonus tracks for Rovo agents, Teamwork Graph and MCP.
6. THE Submission_Package SHALL disclose that the specs and the code were produced with AI assistance.
7. THE Intent_Flow SHALL be ready for the Codegeist submission by Tue Dec 22, 2026, 12:00 PM PST.

### Requirement 15: Scope Boundaries

**User Story:** As the project owner, I want the scope fixed to one loop, so that the project is finishable in a few days.

#### Acceptance Criteria

1. THE Intent_Flow SHALL ship rule-based intents only for the epic-splitting and unacknowledged-blocker loop, and SHALL infer and assess intents only for Jira epics.
2. THE Intent_Flow SHALL train no machine learning model, SHALL call no external language model, and SHALL use Window_Features plus the Scoring_Rules for inference.
3. THE Intent_Flow SHALL include no Bitbucket integration and no onboarding copilot.

### Requirement 16: Learning Notes

**User Story:** As the project owner, I want the repository to explain the platform technology I am using, so that I learn it during the hackathon instead of only receiving working code.

#### Acceptance Criteria

1. THE Intent_Flow repository SHALL contain Learning_Notes.
2. THE Learning_Notes SHALL contain one section for each Platform_Capability that Intent_Flow uses.
3. THE Learning_Notes SHALL state in each section what the Platform_Capability does, how Intent_Flow uses it, and a link to its official Atlassian documentation.
4. WHERE a Platform_Capability is in Preview, THE Learning_Notes SHALL mark it as Preview in its section.
5. WHEN a task that introduces a Platform_Capability is completed, THE Learning_Notes SHALL contain the section for that Platform_Capability.

### Requirement 17: Extensible Intent Registry

**User Story:** As the project owner, I want the set of intents to be data the engine iterates over, so that I can add intents later without rewriting the app.

#### Acceptance Criteria

1. THE Inference_Engine SHALL obtain every intent it can select from the Intent_Registry and SHALL contain no logic that names a specific intent outside the Intent_Definitions.
2. WHEN an Intent_Definition is added to the Intent_Registry, THE Inference_Engine SHALL include it in intent selection without changes to the Feature_Extractor, the Issue_Panel, the apply flow, the Rovo_Agent or the MCP_Tool.
3. THE Issue_Panel SHALL display the intent label of the selected Intent_Definition without a list of labels that is separate from the Intent_Registry.
4. THE Intent_Flow SHALL ship an Intent_Registry that contains the epic-split Intent_Definition followed by the unacknowledged-blocker Intent_Definition, followed by the candidate Intent_Definitions of Requirement 19 that are enabled and no others.

### Requirement 18: Rovo Agent Assessment

**User Story:** As a Jira user, I want the Rovo agent to reason about what I am doing and record its conclusion, so that intents beyond the fixed rules can appear in the Issue Panel without trusting unvalidated model output.

#### Acceptance Criteria

1. THE Rovo_Agent SHALL provide the Record_Action, which accepts an epic key, an intent label, a confidence, a reasoning, a list of evidence references with one-sentence explanations, and a list of Suggested_Actions.
2. WHEN the Record_Action is invoked for a user with opt-in status, THE Intent_Flow SHALL validate that the intent label has between 1 and 80 characters, that the confidence lies between 0.0 and 1.0, that the reasoning has between 1 and 300 characters, that there are at most 5 evidence references and each references an Activity_Event in the current Event_Window of the epic, that each explanation has between 1 and 200 characters, and that each Suggested_Action has a supported type with non-empty values, where an add-comment action targets the epic or one of its child issues and a link action targets a valid issue key.
3. WHEN the validation succeeds, THE Intent_Flow SHALL store the Rovo_Assessment as an Intent_Hypothesis with source Rovo agent and a creation timestamp, separate from the rule-based Intent_Hypothesis of the same epic.
4. IF the validation fails, THEN THE Intent_Flow SHALL store nothing and SHALL return to the Rovo_Agent a message that names each failed check.
5. THE Record_Action SHALL perform no Jira change.
6. THE Issue_Panel SHALL require the user's confirmation before executing any Suggested_Action of a Rovo_Assessment, as for every other Suggested_Action.
7. WHEN the Record_Action is invoked for an epic whose Window_Features are insufficient, THE Intent_Flow SHALL store nothing and SHALL return that more activity is needed.
8. THE Rovo_Agent SHALL instruct the Rovo language model to call the Record_Action only with evidence references that appeared in the output of the Context_Action.
9. THE Rovo_Agent SHALL instruct the Rovo language model to form its own confidence from what the events say, including comment excerpts and page titles, and not to copy the rule-based confidence.

### Requirement 19: Candidate Intents (Optional)

**User Story:** As the project owner, I want the next intents defined in advance in priority order, so that I can add them as time allows without redesigning anything.

#### Acceptance Criteria

1. WHERE the review-limbo intent is enabled, THE Intent_Registry SHALL contain a review-limbo Intent_Definition that scores from the count of child issues in a review status for more than 5 days and from the Idle_Time, and whose Suggested_Actions are add-comment actions on at most 3 child issues that have been in a review status for more than 5 days, asking for the review status. The Jira_Snapshot records only that a child has waited more than 5 days, not for how long, so no order by waiting time is required.
2. WHERE the spec-drift intent is enabled, THE Intent_Registry SHALL contain a spec-drift Intent_Definition that scores 0 when no child issue is In Progress, and otherwise scores higher with more edits to linked Confluence pages in the Event_Window and lower with more comments on child issues, and whose Suggested_Actions are add-comment actions on at most 3 In Progress child issues, naming the most recently edited page.
3. WHERE the silent-handoff intent is enabled, THE Intent_Registry SHALL contain a silent-handoff Intent_Definition that scores from the count of issues the user reassigned with no status change on the same issue within 1 hour and no comment of 40 or more characters by the user on the same issue within 24 hours, and whose Suggested_Actions are add-comment actions with a handoff checklist on at most 3 of those issues.
4. WHERE the reopen-ping-pong intent is enabled, THE Snapshot_Reader SHALL count backward status transitions from the changelog of up to 10 child issues, and THE Intent_Registry SHALL contain a reopen-ping-pong Intent_Definition that scores from the count of child issues with 2 or more backward status transitions, and whose Suggested_Action is an add-comment action asking the participants to agree on acceptance criteria.
5. THE Intent_Flow SHALL be complete and ready for submission when none of the candidate intents is enabled.
6. WHEN the candidate intents are enabled, THE Inference_Engine SHALL still classify the Seed_Dataset as the epic-split intent with a confidence at or above the Confidence_Threshold, whatever the status of the child issues, as long as no child issue is stale.
