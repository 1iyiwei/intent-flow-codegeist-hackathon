import type { ConsentManager } from './consent';
import { appliedKey, assessmentKey, hypothesisKey } from './storage/keys';
import type { KeyValueStore } from './storage/store';
import type { AppliedAction, IntentHypothesis, SuggestedAction } from './types';

// Applying a suggested action. Nothing here trusts the browser: the UI sends only which result and
// which action number, and the action itself is read back from storage.

/** What a Jira write needs. The real one calls the Jira REST API as the user; tests use a fake. */
export interface JiraWriter {
  /** Creates a child issue under the epic and returns its key. */
  createChildIssue(epicKey: string, summary: string): Promise<string>;
  addComment(issueKey: string, body: string): Promise<void>;
  linkIssues(sourceKey: string, targetKey: string, linkTypeName: string): Promise<void>;
}

/** Thrown by a JiraWriter when Jira refuses a change. The reason is safe to show the user. */
export class JiraRejection extends Error {
  constructor(public readonly reason: string) {
    super(reason);
  }
}

export type ApplyResult =
  | { kind: 'applied'; issueKeys: string[] }
  | { kind: 'already_applied'; issueKeys: string[] }
  | { kind: 'rejected'; reason: string };

export interface ApplyDeps {
  store: KeyValueStore;
  consent: Pick<ConsentManager, 'isOptedIn'>;
  jira: JiraWriter;
  now: () => Date;
}

const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

/** The exact Jira changes, in words, shown before the user confirms (Requirement 8.1). */
export function buildConfirmation(action: SuggestedAction, epicKey: string): string {
  switch (action.type) {
    case 'create_child_issues': {
      const list = action.summaries.map((summary) => `"${summary}"`).join(', ');
      return `Create ${action.summaries.length} child issue${action.summaries.length === 1 ? '' : 's'} under ${epicKey}: ${list}.`;
    }
    case 'add_comment':
      return `Add this comment to ${action.issueKey}: "${action.body}"`;
    case 'add_issue_link':
      return `Link ${epicKey} to ${action.targetKey} with the link type "${action.linkType}".`;
  }
}

/** Which key the stored "already applied" record lives under. The action number keeps two actions of one type apart. */
const recordKey = (hypothesisId: string, action: SuggestedAction, index: number) =>
  appliedKey(hypothesisId, `${action.type}-${index}`);

export async function loadApplied(
  store: KeyValueStore,
  hypothesis: IntentHypothesis,
): Promise<Array<string[] | null>> {
  return Promise.all(
    hypothesis.suggestedActions.map(async (action, index) => {
      const record = await store.get<AppliedAction>(recordKey(hypothesis.id, action, index));
      return record ? record.issueKeys : null;
    }),
  );
}

export async function applySuggestedAction(
  deps: ApplyDeps,
  userAccountId: string,
  epicKey: string,
  source: 'rules' | 'rovo_agent',
  actionIndex: number,
): Promise<ApplyResult> {
  if (!(await deps.consent.isOptedIn(userAccountId))) return { kind: 'rejected', reason: 'Opt in before applying suggestions.' };

  const key = source === 'rules' ? hypothesisKey(userAccountId, epicKey) : assessmentKey(userAccountId, epicKey);
  const hypothesis = await deps.store.get<IntentHypothesis>(key);
  const action = hypothesis?.suggestedActions[actionIndex];
  if (!hypothesis || !action) return { kind: 'rejected', reason: 'That suggestion is no longer available. Refresh and try again.' };

  // Applying twice would create duplicate issues or comments, so the second request only reports the first result.
  const earlier = await deps.store.get<AppliedAction>(recordKey(hypothesis.id, action, actionIndex));
  if (earlier) return { kind: 'already_applied', issueKeys: earlier.issueKeys };

  try {
    const issueKeys = await execute(deps.jira, hypothesis.epicKey, action);
    const record: AppliedAction = { userAccountId, actionType: action.type, issueKeys, appliedAt: deps.now().toISOString() };
    await deps.store.set(recordKey(hypothesis.id, action, actionIndex), record);
    return { kind: 'applied', issueKeys };
  } catch (error) {
    // Nothing is recorded, so the suggestion stays available for another try.
    return { kind: 'rejected', reason: error instanceof JiraRejection ? error.reason : 'Jira could not apply the change.' };
  }
}

async function execute(jira: JiraWriter, epicKey: string, action: SuggestedAction): Promise<string[]> {
  switch (action.type) {
    case 'create_child_issues': {
      const created: string[] = [];
      try {
        for (const summary of action.summaries) created.push(await jira.createChildIssue(epicKey, summary));
      } catch (error) {
        const reason = error instanceof JiraRejection ? error.reason : 'Jira could not create an issue.';
        const done = created.length > 0 ? ` (already created: ${created.join(', ')})` : '';
        throw new JiraRejection(`${reason}${done}`);
      }
      return created;
    }
    case 'add_comment':
      requireKey(action.issueKey);
      await jira.addComment(action.issueKey, action.body);
      return [action.issueKey];
    case 'add_issue_link':
      requireKey(action.targetKey);
      await jira.linkIssues(epicKey, action.targetKey, action.linkType);
      return [epicKey, action.targetKey];
  }
}

function requireKey(key: string): void {
  if (!ISSUE_KEY.test(key)) throw new JiraRejection(`"${key}" is not a valid issue key.`);
}
