import { MS_PER_DAY } from '../events';
import type { IntentDefinition } from './registry';
import { cap, clamp01, pickEvidence } from './common';

export const MAX_REVIEW_COMMENTS = 3;

// "Work is waiting in review, and nobody is picking it up."
// Signals: child issues that have sat in a review status for more than 5 days (from the Jira
// snapshot), and how long the epic has been quiet.
// Weights: 0.6 stale reviews (2 or more is the maximum), 0.4 idle time (7 days is the maximum).
// Without a stale review the score is at most 0.4, under the 0.6 needed for a suggestion.
export const reviewLimboIntent: IntentDefinition = {
  id: 'review_limbo',
  label: 'Work is waiting in review',

  score(f) {
    return clamp01((0.6 * cap(f.inReviewOver5dCount, 2)) / 2 + 0.4 * Math.min(f.idleMs / (7 * MS_PER_DAY), 1));
  },

  selectEvidence(window) {
    return pickEvidence(window, ['issue_transitioned', 'issue_commented']);
  },

  selectFindings(snapshot) {
    if (snapshot.errored) return [];
    return snapshot.children
      .filter((child) => child.inReviewOver5d)
      .slice(0, 5)
      .map((child) => ({ issueKey: child.key, text: `${child.key} has been in "${child.statusName}" for more than 5 days.` }));
  },

  // The snapshot knows that a ticket has waited more than 5 days, not how long, so each stale
  // review ticket gets the same nudge, at most 3.
  buildActions({ snapshot }) {
    if (snapshot.errored) return [];
    return snapshot.children
      .filter((child) => child.inReviewOver5d)
      .slice(0, MAX_REVIEW_COMMENTS)
      .map((child) => ({
        type: 'add_comment' as const,
        issueKey: child.key,
        body: `This has been waiting in "${child.statusName}" for more than 5 days. Who is reviewing it, and is anything needed to finish the review?`,
      }));
  },
};
