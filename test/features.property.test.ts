import * as fc from 'fast-check';
import { describe, expect } from 'vitest';
import { test } from '@fast-check/vitest';
import { ACTION_TYPES, MS_PER_DAY, eventTime } from '../src/events';
import { WINDOW_MAX_AGE_MS, WINDOW_MAX_EVENTS, buildEventWindow, extractWindowFeatures } from '../src/features';
import type { ActivityEvent, JiraSnapshot } from '../src/types';
import { BASE_TIME, eventArb, eventListArb, featuresArb, snapshotArb } from './helpers';

const runs = { numRuns: 100 };
const nowArb = fc.integer({ min: 0, max: 60 * MS_PER_DAY }).map((offset) => new Date(BASE_TIME + offset));

describe('feature extraction properties', () => {
  // Feature: intent-flow, Property 6: Window_Features JSON round trip
  test.prop([featuresArb], runs)('Property 6: WindowFeatures survive a JSON round trip unchanged', (features) => {
    const once = JSON.stringify(features);
    expect(JSON.stringify(JSON.parse(once))).toBe(once);
  });

  // Feature: intent-flow, Property 7: Event window selection is bounded and related
  test.prop([eventListArb, fc.constantFrom('E-1', 'E-2', 'E-3')], runs)(
    'Property 7: the window is only the epic, at most 20 events, within 7 days of the newest, and the smaller candidate',
    (events, epicKey) => {
      const window = buildEventWindow(events, epicKey);

      expect(window.every((e) => e.epicKey === epicKey)).toBe(true);
      expect(window.length).toBeLessThanOrEqual(WINDOW_MAX_EVENTS);

      if (window.length > 0) {
        const newest = eventTime(window[window.length - 1]);
        expect(window.every((e) => eventTime(e) >= newest - WINDOW_MAX_AGE_MS)).toBe(true);
      }

      // The model: both limits as plain filters over the sorted related events.
      const related = events.filter((e) => e.epicKey === epicKey).sort((a, b) => eventTime(a) - eventTime(b));
      const lastTwenty = related.slice(-WINDOW_MAX_EVENTS).length;
      const withinSevenDays =
        related.length === 0
          ? 0
          : related.filter((e) => eventTime(e) >= eventTime(related[related.length - 1]) - WINDOW_MAX_AGE_MS).length;
      expect(window.length).toBe(Math.min(lastTwenty, withinSevenDays));

      // Oldest first.
      for (let i = 1; i < window.length; i++) {
        expect(eventTime(window[i])).toBeGreaterThanOrEqual(eventTime(window[i - 1]));
      }
    },
  );

  // Feature: intent-flow, Property 8: Window feature counts are internally consistent
  test.prop([eventListArb, snapshotArb, nowArb], runs)(
    'Property 8: counts, gaps, idle time and snapshot counts agree with a plain reference',
    (events, snapshot, now) => {
      const window = buildEventWindow(events, 'E-1');
      const f = extractWindowFeatures(window, 'E-1', snapshot, now);

      expect(ACTION_TYPES.reduce((sum, type) => sum + f.countsByActionType[type], 0)).toBe(window.length);
      expect(f.timeGapsMs).toHaveLength(Math.max(0, window.length - 1));
      expect(f.timeGapsMs.every((gap) => gap >= 0)).toBe(true);

      // Reference implementation, written the slow obvious way.
      let delayed = 0;
      window.forEach((event, i) => {
        if (event.actionType !== 'issue_transitioned') return;
        for (let j = i - 1; j >= 0; j--) {
          if (window[j].artifactKey === event.artifactKey) {
            if (eventTime(event) - eventTime(window[j]) > 3 * MS_PER_DAY) delayed += 1;
            break;
          }
        }
      });
      expect(f.delayedTransitionCount).toBe(delayed);
      expect(f.childCommentCount).toBe(window.filter((e) => e.actionType === 'issue_commented' && e.artifactKey !== 'E-1').length);
      expect(f.linkedPageEditCount).toBe(window.filter((e) => e.actionType === 'page_updated').length);

      const expectedIdle = window.length === 0 ? 0 : Math.max(0, now.getTime() - eventTime(window[window.length - 1]));
      expect(f.idleMs).toBe(expectedIdle);

      const usable = snapshot.errored ? [] : snapshot.children;
      expect(f.inProgressOver7dCount).toBe(usable.filter((c) => c.inProgressOver7d).length);
      expect(f.inReviewOver5dCount).toBe(usable.filter((c) => c.inReviewOver5d).length);
      // Silent handoffs, counted the slow way: distinct issues with a reassignment that has no
      // status change within an hour and no comment of 40+ characters within a day.
      const silent = new Set<string>();
      for (const a of window) {
        if (a.actionType !== 'issue_assigned') continue;
        let explained = false;
        for (const o of window) {
          if (o.artifactKey !== a.artifactKey) continue;
          const gap = Math.abs(eventTime(o) - eventTime(a));
          if (o.actionType === 'issue_transitioned' && gap <= 3600_000) explained = true;
          if (o.actionType === 'issue_commented' && gap <= 24 * 3600_000 && o.excerpt.trim().length >= 40) explained = true;
        }
        if (!explained) silent.add(a.artifactKey);
      }
      expect(f.silentHandoffCount).toBe(silent.size);
      expect(f.inProgressChildCount).toBe(usable.filter((c) => c.statusCategory === 'indeterminate' && !/review/i.test(c.statusName)).length);
      expect(f.snapshotAvailable).toBe(!snapshot.errored);

      // Same inputs, same output.
      expect(extractWindowFeatures(window, 'E-1', snapshot, now)).toEqual(f);
    },
  );

  // Feature: intent-flow, Property 9: Insufficient flag matches window size
  test.prop([fc.array(eventArb, { maxLength: 8 }), snapshotArb, nowArb], runs)(
    'Property 9: insufficient exactly when under 3 events and no In Progress or review child',
    (events, snapshot: JiraSnapshot, now) => {
      const window: ActivityEvent[] = buildEventWindow(events, 'E-1');
      const usable = snapshot.errored ? [] : snapshot.children;
      const hasActiveChild = usable.some((c) => c.statusCategory === 'indeterminate' || /review/i.test(c.statusName));
      expect(extractWindowFeatures(window, 'E-1', snapshot, now).insufficient).toBe(window.length < 3 && !hasActiveChild);
    },
  );
});
