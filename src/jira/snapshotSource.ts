import api, { route } from '@forge/api';
import type { ChildRow, SnapshotSource } from '../snapshot';

// The real Jira search behind the snapshot, run as the signed-in user. Not yet run on a live site.

type SearchResponse = {
  issues?: Array<{ key?: string; fields?: { status?: { name?: string; statusCategory?: { key?: string } } } }>;
};

const CATEGORIES = new Set(['new', 'indeterminate', 'done']);

export const forgeSnapshotSource: SnapshotSource = {
  async searchIssues(jql: string, maxResults: number): Promise<ChildRow[]> {
    const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ jql, fields: ['status'], maxResults }),
    });
    if (!response.ok) throw new Error(`search: HTTP ${response.status}`);
    const data = (await response.json()) as SearchResponse;
    return (data.issues ?? []).flatMap((issue) => {
      const status = issue.fields?.status;
      const category = status?.statusCategory?.key;
      return issue.key && status?.name && category && CATEGORIES.has(category)
        ? [{ key: issue.key, statusName: status.name, statusCategory: category as ChildRow['statusCategory'] }]
        : [];
    });
  },
};
