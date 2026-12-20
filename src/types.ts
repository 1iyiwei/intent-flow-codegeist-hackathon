// Shared types for Intent Flow. Everything here is plain JSON: strings, numbers, booleans,
// arrays and objects. Timestamps are ISO 8601 strings, never Date objects. That keeps values
// identical after a trip through Forge storage (which serializes with JSON.stringify).

export type ActionType = 'issue_updated' | 'issue_commented' | 'issue_transitioned' | 'issue_assigned' | 'page_updated';

/** One recorded user action on a Jira issue or a Confluence page. */
export interface ActivityEvent {
  userAccountId: string;
  actionType: ActionType;
  artifactKey: string; // Jira issue key or Confluence page id
  artifactType: 'jira_issue' | 'confluence_page';
  epicKey: string | null; // the epic this artifact belongs to, when it can be resolved
  timestamp: string; // ISO 8601
  excerpt: string; // at most 280 characters
  artifactTitle?: string; // a readable name for the artifact, when known (for example a page title)
  seeded?: boolean; // true for events written by the replay command
}

/** The numbers the intent rules read. Built from the event window and the Jira snapshot. */
export interface WindowFeatures {
  insufficient: boolean;
  countsByActionType: Record<ActionType, number>;
  timeGapsMs: number[]; // gaps between consecutive events, oldest first
  delayedTransitionCount: number;
  childCommentCount: number;
  linkedPageEditCount: number;
  idleMs: number; // now minus the newest event in the window
  inProgressOver7dCount: number; // from the Jira snapshot
  inReviewOver5dCount: number; // from the Jira snapshot
  inProgressChildCount: number; // children In Progress right now, not counting review statuses, from the Jira snapshot
  silentHandoffCount: number; // issues the user handed to someone else with no status change or note around it
  snapshotAvailable: boolean;
}

/** One child issue of an epic, as read from Jira when an inference runs. */
export interface ChildIssueSnapshot {
  key: string;
  statusName: string;
  statusCategory: 'new' | 'indeterminate' | 'done'; // 'indeterminate' is Jira's In Progress category
  inProgressOver7d: boolean;
  inReviewOver5d: boolean;
}

export interface JiraSnapshot {
  children: ChildIssueSnapshot[];
  errored: boolean;
}

/** Points at one event and says, in one sentence, how it supports the intent. */
export interface EvidenceItem {
  eventRef: string; // see eventRef() in the event module
  explanation: string;
  seeded?: boolean;
}

/** A statement about the current state of one child issue, taken from the Jira snapshot. */
export interface Finding {
  issueKey: string;
  text: string;
}

export type SuggestedAction =
  | { type: 'create_child_issues'; summaries: string[] }
  | { type: 'add_issue_link'; targetKey: string; linkType: string }
  | { type: 'add_comment'; issueKey: string; body: string };

export type SuggestedActionType = SuggestedAction['type'];

/** The result of an inference, from the rules or from the Rovo agent. */
export interface IntentHypothesis {
  id: string;
  epicKey: string;
  intentId: string | null; // registry id for source 'rules', null for free-text agent assessments
  intentLabel: string;
  source: 'rules' | 'rovo_agent';
  confidence: number; // 0.0 to 1.0
  evidence: EvidenceItem[];
  findings: Finding[];
  suggestedActions: SuggestedAction[];
  lacksGraphContext: boolean;
  lacksJiraSnapshot: boolean;
  childrenRead?: number | null; // how many child issues the Jira snapshot found, null when it failed
  reasoning?: string; // for a Rovo agent assessment: the agent's own explanation, at most 300 characters
  createdAt: string;
}

export interface ConsentRecord {
  userAccountId: string;
  status: 'opt_in' | 'opt_out';
  updatedAt: string;
}

/**
 * Records that a suggested action was confirmed and executed, so it is never applied twice.
 * It holds no user id: it outlives an opt-out, so it must not hold personal data.
 */
export interface AppliedAction {
  actionType: SuggestedActionType;
  issueKeys: string[];
  appliedAt: string;
}
