import { silentHandoffKeys } from '../features';
import type { IntentDefinition } from './registry';
import { cap, clamp01, pickEvidence } from './common';

export const MAX_HANDOFF_COMMENTS = 3;
const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

// "You are handing work off, but the next person has no context."
// Signal: issues the user reassigned to someone else (or unassigned) with no status change within
// an hour and no note of 40 or more characters within a day, on the same issue.
// One silent handoff is enough for a suggestion (0.6), more raise it: 2 gives 0.75, 3 or more 0.9.
// The suggestion is a comment, so a false alarm costs the user only a dismissed suggestion.
export const silentHandoffIntent: IntentDefinition = {
  id: 'silent_handoff',
  label: 'Handing off work without context',

  score(f) {
    if (f.silentHandoffCount === 0) return 0;
    return clamp01(0.6 + 0.15 * (cap(f.silentHandoffCount, 3) - 1));
  },

  selectEvidence(window) {
    return pickEvidence(window, ['issue_assigned']);
  },

  selectFindings() {
    return []; // the signal is in the user's own events, not in the child issues' current state
  },

  buildActions({ window }) {
    return silentHandoffKeys(window)
      .filter((key) => ISSUE_KEY.test(key))
      .slice(0, MAX_HANDOFF_COMMENTS)
      .map((issueKey) => ({
        type: 'add_comment' as const,
        issueKey,
        body:
          'Handoff note: what is done so far, what is left, where the related spec or code is, and who to ask with questions. ' +
          'Please add the details here, so the new owner can pick this up.',
      }));
  },
};
