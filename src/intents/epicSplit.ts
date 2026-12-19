import type { IntentDefinition } from './registry';
import { cap, clamp01, pickEvidence, tidy } from './common';

// "You are probably preparing to split this epic."
// Signals: edits to linked Confluence pages, comments on child issues, and updates.
// Weights: 0.5 pages, 0.3 child comments, 0.2 updates. They sum to 1.0, so the score is in [0, 1].
export const epicSplitIntent: IntentDefinition = {
  id: 'preparing_to_split_epic',
  label: 'Preparing to split this epic',

  score(f) {
    return clamp01(
      (0.5 * cap(f.linkedPageEditCount, 3)) / 3 +
        (0.3 * cap(f.childCommentCount, 5)) / 5 +
        (0.2 * cap(f.countsByActionType.issue_updated, 5)) / 5,
    );
  },

  selectEvidence(window) {
    return pickEvidence(window, ['page_updated', 'issue_commented', 'issue_updated']);
  },

  selectFindings() {
    return []; // this intent does not use the Jira snapshot
  },

  buildActions({ epicKey, relatedTitles }) {
    const fromTitles = relatedTitles
      .map((title) => tidy(title, 100))
      .filter((title) => title.length > 0)
      .slice(0, 3)
      .map((title) => `Follow-up: ${title}`);
    const summaries =
      fromTitles.length > 0 ? fromTitles : [1, 2, 3].map((part) => `Split from ${epicKey}: part ${part}`);
    return [{ type: 'create_child_issues', summaries }];
  },
};
