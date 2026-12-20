import type { ActionType, ActivityEvent } from './types';

export const ACTION_TYPES: readonly ActionType[] = [
  'issue_updated',
  'issue_commented',
  'issue_transitioned',
  'issue_assigned',
  'page_updated',
];

export const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** A stable name for one event. Evidence items point at events with this string. */
export function eventRef(event: Pick<ActivityEvent, 'artifactKey' | 'actionType' | 'timestamp'>): string {
  return `${event.artifactKey}|${event.actionType}|${event.timestamp}`;
}

/** The time of an event in milliseconds, or NaN when the timestamp cannot be parsed. */
export function eventTime(event: Pick<ActivityEvent, 'timestamp'>): number {
  return Date.parse(event.timestamp);
}
