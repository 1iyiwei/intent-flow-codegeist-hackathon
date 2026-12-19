import { MS_PER_DAY } from '../events';
import type { IntentDefinition } from './registry';
import { cap, clamp01, pickEvidence } from './common';

// "You are probably stuck, and nobody has been told."
// Signals, strongest first: child issues In Progress for over 7 days, how long the epic has been
// quiet, transitions that came after a long wait, and comments on child issues.
// Weights: 0.35, 0.25, 0.20, 0.20. They sum to 1.0, so the score is in [0, 1].
export const unacknowledgedBlockerIntent: IntentDefinition = {
  id: 'unacknowledged_blocker',
  label: 'Possibly stuck on an unacknowledged blocker',

  score(f) {
    return clamp01(
      (0.35 * cap(f.inProgressOver7dCount, 2)) / 2 +
        0.25 * Math.min(f.idleMs / (7 * MS_PER_DAY), 1) +
        (0.2 * cap(f.delayedTransitionCount, 2)) / 2 +
        (0.2 * cap(f.childCommentCount, 3)) / 3,
    );
  },

  selectEvidence(window) {
    return pickEvidence(window, ['issue_transitioned', 'issue_commented']);
  },

  selectFindings(snapshot) {
    if (snapshot.errored) return [];
    return snapshot.children
      .filter((child) => child.inProgressOver7d)
      .slice(0, 5)
      .map((child) => ({ issueKey: child.key, text: `${child.key} has been In Progress for more than 7 days.` }));
  },

  buildActions({ epicKey, features }) {
    const parts: string[] = [];
    if (features.inProgressOver7dCount > 0) {
      const n = features.inProgressOver7dCount;
      parts.push(`${n} child issue${n === 1 ? ' has' : 's have'} been In Progress for more than 7 days`);
    }
    const idleDays = Math.floor(features.idleMs / MS_PER_DAY);
    if (idleDays >= 1) {
      parts.push(`there has been no recorded activity on this epic for ${idleDays} day${idleDays === 1 ? '' : 's'}`);
    }
    const detail = parts.length > 0 ? ` (${parts.join(', and ')})` : '';
    const body = `Status check${detail}. Could you share a short update, or say what is blocking the work?`;
    return [{ type: 'add_comment', issueKey: epicKey, body }];
  },
};
