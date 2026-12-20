import { eventRef, eventTime } from '../events';
import type { ActionType, ActivityEvent, EvidenceItem } from '../types';

export const MAX_EVIDENCE = 5;

/** The smaller of n and cap. */
export const cap = (n: number, limit: number) => Math.min(n, limit);

/** Keeps a score inside [0, 1] even if the weights are changed carelessly later. */
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** One plain sentence about an event, with no user text in it. */
export function describeEvent(event: ActivityEvent): string {
  switch (event.actionType) {
    case 'page_updated':
      return event.artifactTitle
        ? `You edited the linked Confluence page "${event.artifactTitle}".`
        : `You edited a linked Confluence page (${event.artifactKey}).`;
    case 'issue_commented':
      return `You commented on ${event.artifactKey}.`;
    case 'issue_transitioned':
      return `You moved ${event.artifactKey} to a new status.`;
    case 'issue_assigned':
      return event.excerpt === 'unassigned' ? `You unassigned ${event.artifactKey}.` : `You reassigned ${event.artifactKey} to someone else.`;
    case 'issue_updated':
      return `You updated ${event.artifactKey}.`;
  }
}

/**
 * Picks up to 5 events, newest first. Events whose action type is relevant to the intent come
 * first choice. When none is relevant, the 5 newest events are used instead.
 * `window` is oldest first, as produced by buildEventWindow.
 */
export function pickEvidence(window: ActivityEvent[], relevant: readonly ActionType[]): EvidenceItem[] {
  const newestFirst = [...window].sort((a, b) => eventTime(b) - eventTime(a));
  const relevantEvents = newestFirst.filter((e) => relevant.includes(e.actionType));
  const chosen = (relevantEvents.length > 0 ? relevantEvents : newestFirst).slice(0, MAX_EVIDENCE);
  return chosen.map((event) => ({
    eventRef: eventRef(event),
    explanation: describeEvent(event),
    ...(event.seeded ? { seeded: true } : {}),
  }));
}

/** Collapses whitespace and shortens text so it is safe to use inside a generated summary. */
export function tidy(text: string, maxLength: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= maxLength ? flat : `${flat.slice(0, maxLength - 1).trimEnd()}…`;
}
