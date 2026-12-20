import { ACTION_TYPES, MS_PER_DAY, eventRef, eventTime } from './events';
import type { ActionType, ActivityEvent, JiraSnapshot, WindowFeatures } from './types';

// Feature extraction: pure functions from events (and a Jira snapshot) to numbers.
// Nothing here touches the network or storage, which makes it easy to test.

export const WINDOW_MAX_EVENTS = 20;
export const WINDOW_MAX_AGE_MS = 7 * MS_PER_DAY;
export const DELAYED_TRANSITION_MS = 3 * MS_PER_DAY;
export const MIN_EVENTS_FOR_INFERENCE = 3;

/** Oldest first. Ties are broken by the event reference so the order is always the same. */
function chronological(events: ActivityEvent[]): ActivityEvent[] {
  return [...events].sort((a, b) => {
    const byTime = eventTime(a) - eventTime(b);
    if (byTime !== 0) return byTime;
    const refA = eventRef(a);
    const refB = eventRef(b);
    return refA < refB ? -1 : refA > refB ? 1 : 0;
  });
}

/**
 * Picks the events that describe what the user is doing on one epic: the last 20 events or the
 * last 7 days before the newest event, whichever gives fewer. The result is oldest first.
 *
 * Both limits count back from the newest event, not from now. A stalled epic has old events, and
 * we still want to look at them. How long it has been quiet is measured separately, as idleMs.
 * Events with an unreadable timestamp are ignored.
 */
export function buildEventWindow(events: ActivityEvent[], epicKey: string): ActivityEvent[] {
  const related = chronological(events.filter((e) => e.epicKey === epicKey && !Number.isNaN(eventTime(e))));
  if (related.length === 0) return [];

  const byCount = related.slice(-WINDOW_MAX_EVENTS);
  const cutoff = eventTime(related[related.length - 1]) - WINDOW_MAX_AGE_MS;
  const byTime = related.filter((e) => eventTime(e) >= cutoff);
  return byCount.length <= byTime.length ? byCount : byTime;
}

function emptyCounts(): Record<ActionType, number> {
  return Object.fromEntries(ACTION_TYPES.map((type) => [type, 0])) as Record<ActionType, number>;
}

const REVIEW_STATUS = /review/i;

/**
 * Turns an event window and the current Jira snapshot into the numbers the intent rules read.
 * `window` must be oldest first, as returned by buildEventWindow.
 */
export function extractWindowFeatures(
  window: ActivityEvent[],
  epicKey: string,
  snapshot: JiraSnapshot,
  now: Date,
): WindowFeatures {
  const countsByActionType = emptyCounts();
  const timeGapsMs: number[] = [];
  const lastSeenByArtifact = new Map<string, number>();
  let delayedTransitionCount = 0;
  let childCommentCount = 0;
  let linkedPageEditCount = 0;

  let previousTime: number | null = null;
  for (const event of window) {
    const time = eventTime(event);
    countsByActionType[event.actionType] += 1;
    if (previousTime !== null) timeGapsMs.push(time - previousTime);
    previousTime = time;

    // A transition is delayed when the same artifact had been quiet for more than 3 days.
    if (event.actionType === 'issue_transitioned') {
      const last = lastSeenByArtifact.get(event.artifactKey);
      if (last !== undefined && time - last > DELAYED_TRANSITION_MS) delayedTransitionCount += 1;
    }
    lastSeenByArtifact.set(event.artifactKey, time);

    if (event.actionType === 'issue_commented' && event.artifactKey !== epicKey) childCommentCount += 1;
    if (event.actionType === 'page_updated') linkedPageEditCount += 1;
  }

  const newest = window.length > 0 ? eventTime(window[window.length - 1]) : null;
  // With no events there is nothing to measure the quiet time from, so it is 0. The snapshot
  // counts carry the signal for an epic that has no recorded activity at all.
  const idleMs = newest === null ? 0 : Math.max(0, now.getTime() - newest);

  const children = snapshot.errored ? [] : snapshot.children;
  const hasActiveChild = children.some((c) => c.statusCategory === 'indeterminate' || REVIEW_STATUS.test(c.statusName));

  return {
    insufficient: window.length < MIN_EVENTS_FOR_INFERENCE && !hasActiveChild,
    countsByActionType,
    timeGapsMs,
    delayedTransitionCount,
    childCommentCount,
    linkedPageEditCount,
    idleMs,
    inProgressOver7dCount: children.filter((c) => c.inProgressOver7d).length,
    inReviewOver5dCount: children.filter((c) => c.inReviewOver5d).length,
    inProgressChildCount: children.filter((c) => c.statusCategory === 'indeterminate' && !REVIEW_STATUS.test(c.statusName)).length,
    snapshotAvailable: !snapshot.errored,
  };
}
