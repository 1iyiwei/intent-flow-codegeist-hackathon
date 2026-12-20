import { eventTime } from '../events';
import type { IntentDefinition } from './registry';
import { cap, clamp01, pickEvidence, tidy } from './common';

export const MAX_DRIFT_COMMENTS = 3;

// "The spec is changing under work that has already started."
// Signals: edits to the Confluence pages linked to the epic, while at least one child is In
// Progress, with little discussion on the child issues.
//
// Page edits are also a sign of an epic split. What tells the two apart is the discussion: an
// epic being split shows comments spread across its children, while a drifting spec changes
// quietly. So comments lower this score, and the demo pattern (3 page edits, 5 child comments)
// still reads as a split.
// Weights: 0.6 page edits (3 or more is the maximum), 0.4 for few child comments (5 or more
// gives nothing). With no child In Progress the score is 0.
export const specDriftIntent: IntentDefinition = {
  id: 'spec_drift',
  label: 'The spec is changing under work in progress',

  score(f) {
    if (f.inProgressChildCount === 0) return 0;
    return clamp01((0.6 * cap(f.linkedPageEditCount, 3)) / 3 + 0.4 * (1 - cap(f.childCommentCount, 5) / 5));
  },

  selectEvidence(window) {
    return pickEvidence(window, ['page_updated']);
  },

  selectFindings(snapshot) {
    if (snapshot.errored) return [];
    return snapshot.children
      .filter((child) => child.statusCategory === 'indeterminate' && !/review/i.test(child.statusName))
      .slice(0, 5)
      .map((child) => ({ issueKey: child.key, text: `${child.key} is in progress while the linked spec is changing.` }));
  },

  buildActions({ snapshot, window }) {
    if (snapshot.errored) return [];
    const newestEdit = window.filter((e) => e.actionType === 'page_updated').sort((a, b) => eventTime(b) - eventTime(a))[0];
    const page = newestEdit ? `"${tidy(newestEdit.artifactTitle ?? `page ${newestEdit.artifactKey}`, 100)}"` : 'the linked spec';
    return snapshot.children
      .filter((child) => child.statusCategory === 'indeterminate' && !/review/i.test(child.statusName))
      .slice(0, MAX_DRIFT_COMMENTS)
      .map((child) => ({
        type: 'add_comment' as const,
        issueKey: child.key,
        body: `The linked spec ${page} changed while this was in progress. Please check that this work still matches it.`,
      }));
  },
};
