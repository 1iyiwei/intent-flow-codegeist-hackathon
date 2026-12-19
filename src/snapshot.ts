import type { ChildIssueSnapshot, JiraSnapshot } from './types';

// The Jira snapshot: the current status of an epic's child issues, and which of them have been
// stuck too long. Stalled work produces no events, so this is read from Jira when an inference runs.

export const MAX_CHILDREN = 50;
export const IN_PROGRESS_STALE_DAYS = 7;
export const REVIEW_STALE_DAYS = 5;

const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;
const REVIEW_STATUS = /review/i;

export interface ChildRow {
  key: string;
  statusName: string;
  statusCategory: ChildIssueSnapshot['statusCategory'];
}

export interface SnapshotSource {
  /** Runs a JQL search as the user and returns each issue's key, status name and status category. */
  searchIssues(jql: string, maxResults: number): Promise<ChildRow[]>;
}

/** A review status is one whose name contains "review", for example "In Review" or "Code Review". */
export const isReviewStatus = (statusName: string) => REVIEW_STATUS.test(statusName);

/** In Progress is Jira's In Progress category, leaving out review statuses, which have their own counter. */
export const isInProgress = (child: ChildRow) => child.statusCategory === 'indeterminate' && !isReviewStatus(child.statusName);

/** Pure: turns the children and the two sets of stale keys into the snapshot entries. */
export function buildSnapshot(
  children: ChildRow[],
  staleInProgressKeys: ReadonlySet<string>,
  staleReviewKeys: ReadonlySet<string>,
): ChildIssueSnapshot[] {
  return children.map((child) => ({
    key: child.key,
    statusName: child.statusName,
    statusCategory: child.statusCategory,
    inProgressOver7d: isInProgress(child) && staleInProgressKeys.has(child.key),
    inReviewOver5d: isReviewStatus(child.statusName) && staleReviewKeys.has(child.key),
  }));
}

/**
 * Reads up to 50 children of the epic, then asks Jira which of the In Progress and review ones
 * have not changed status for 7 and 5 days. At most three searches.
 *
 * We use the JQL history operator `status CHANGED`, not the `statusCategoryChangedDate` field,
 * because that field does not change when an issue moves between two statuses of the same
 * category, for example from In Progress to In Review.
 */
export async function readJiraSnapshot(source: SnapshotSource, epicKey: string): Promise<JiraSnapshot> {
  const failed: JiraSnapshot = { children: [], errored: true };
  if (!ISSUE_KEY.test(epicKey)) return failed;
  try {
    const children = (await source.searchIssues(`parent = ${epicKey}`, MAX_CHILDREN))
      .filter((child) => ISSUE_KEY.test(child.key))
      .slice(0, MAX_CHILDREN);

    const stale = async (keys: string[], days: number): Promise<Set<string>> => {
      if (keys.length === 0) return new Set();
      const found = await source.searchIssues(`key in (${keys.join(', ')}) AND NOT status CHANGED AFTER -${days}d`, keys.length);
      return new Set(found.map((issue) => issue.key));
    };

    const staleInProgress = await stale(children.filter(isInProgress).map((c) => c.key), IN_PROGRESS_STALE_DAYS);
    const staleReview = await stale(children.filter((c) => isReviewStatus(c.statusName)).map((c) => c.key), REVIEW_STALE_DAYS);
    return { children: buildSnapshot(children, staleInProgress, staleReview), errored: false };
  } catch {
    return failed;
  }
}
