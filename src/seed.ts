import type { ActivityEvent } from './types';

// The demo data: twelve events that look like a user preparing to split an epic. Three edits to a
// linked wiki page, five comments on child issues, and four updates, spread over about two days.
// A fresh install has no history, so the replay command writes these in (marked as seeded).

const HOUR = 60 * 60 * 1000;

interface SeedTemplate {
  hoursAgo: number; // 0 is the newest event
  actionType: ActivityEvent['actionType'];
  artifactKey: string; // 'EPIC' stands for the epic itself
  artifactType: ActivityEvent['artifactType'];
  excerpt: string;
}

export const SEED_TEMPLATES: readonly SeedTemplate[] = [
  { hoursAgo: 0, actionType: 'issue_updated', artifactKey: 'EPIC', artifactType: 'jira_issue', excerpt: 'changed: description' },
  { hoursAgo: 1, actionType: 'issue_commented', artifactKey: 'DEMO-1', artifactType: 'jira_issue', excerpt: 'This needs its own rollout plan.' },
  { hoursAgo: 2, actionType: 'page_updated', artifactKey: 'demo-page-1', artifactType: 'confluence_page', excerpt: 'Reworked the scope section.' },
  { hoursAgo: 5, actionType: 'issue_commented', artifactKey: 'DEMO-2', artifactType: 'jira_issue', excerpt: 'Edge case: retries after a timeout.' },
  { hoursAgo: 6, actionType: 'issue_updated', artifactKey: 'EPIC', artifactType: 'jira_issue', excerpt: 'changed: labels' },
  { hoursAgo: 9, actionType: 'issue_commented', artifactKey: 'DEMO-3', artifactType: 'jira_issue', excerpt: 'Can we ship this part separately?' },
  { hoursAgo: 20, actionType: 'issue_updated', artifactKey: 'EPIC', artifactType: 'jira_issue', excerpt: 'changed: summary' },
  { hoursAgo: 24, actionType: 'page_updated', artifactKey: 'demo-page-1', artifactType: 'confluence_page', excerpt: 'Added open questions.' },
  { hoursAgo: 26, actionType: 'issue_commented', artifactKey: 'DEMO-2', artifactType: 'jira_issue', excerpt: 'Split off the migration work.' },
  { hoursAgo: 30, actionType: 'issue_commented', artifactKey: 'DEMO-4', artifactType: 'jira_issue', excerpt: 'Blocked until the API design is final.' },
  { hoursAgo: 48, actionType: 'page_updated', artifactKey: 'demo-page-1', artifactType: 'confluence_page', excerpt: 'First draft of the design.' },
  { hoursAgo: 50, actionType: 'issue_updated', artifactKey: 'EPIC', artifactType: 'jira_issue', excerpt: 'changed: priority' },
];

/**
 * The seed events for one user and epic, shifted in time so that the newest one happens exactly
 * at `now`, with the gaps between events unchanged. Events are returned oldest first.
 */
export function seedEvents(userAccountId: string, epicKey: string, now: Date): ActivityEvent[] {
  return SEED_TEMPLATES.map((template) => ({
    userAccountId,
    actionType: template.actionType,
    artifactKey: template.artifactKey === 'EPIC' ? epicKey : template.artifactKey,
    artifactType: template.artifactType,
    epicKey,
    timestamp: new Date(now.getTime() - template.hoursAgo * HOUR).toISOString(),
    excerpt: template.excerpt,
    seeded: true,
  })).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
}
