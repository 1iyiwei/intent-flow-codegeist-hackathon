import api, { route } from '@forge/api';
import type { Response } from '@forge/api';
import { JiraRejection } from '../apply';
import type { JiraWriter } from '../apply';

// The real Jira calls, made as the signed-in user (asUser), so Jira's own permissions apply.
// Nothing here has been run against a live site yet. The first real test is the demo run.

const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;
const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };

function requireKey(key: string): void {
  if (!ISSUE_KEY.test(key)) throw new JiraRejection(`"${key}" is not a valid issue key.`);
}

/** Turns an error answer from Jira into a rejection whose message is safe to show the user. */
async function rejection(response: Response, fallback: string): Promise<JiraRejection> {
  try {
    const data = (await response.json()) as { errorMessages?: unknown[]; errors?: Record<string, unknown> };
    const messages = [...(data.errorMessages ?? []), ...Object.values(data.errors ?? {})].filter((m): m is string => typeof m === 'string');
    if (messages.length > 0) return new JiraRejection(messages.join(' '));
  } catch {
    // fall through to the generic message
  }
  return new JiraRejection(`${fallback} (HTTP ${response.status}).`);
}

/** Jira stores comments as a document tree, so a plain sentence becomes one paragraph. */
const toDocument = (text: string) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

export const forgeJiraWriter: JiraWriter = {
  async createChildIssue(epicKey, summary) {
    requireKey(epicKey);
    const epicResponse = await api.asUser().requestJira(route`/rest/api/3/issue/${epicKey}?fields=project`);
    if (!epicResponse.ok) throw await rejection(epicResponse, 'Could not read the epic');
    const projectKey = ((await epicResponse.json()) as { fields?: { project?: { key?: string } } }).fields?.project?.key;
    if (!projectKey) throw new JiraRejection('Could not find the epic\'s project.');

    const response = await api.asUser().requestJira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        fields: { project: { key: projectKey }, parent: { key: epicKey }, summary, issuetype: { name: 'Task' } },
      }),
    });
    if (!response.ok) throw await rejection(response, 'Could not create the issue');
    return ((await response.json()) as { key: string }).key;
  },

  async addComment(issueKey, body) {
    requireKey(issueKey);
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ body: toDocument(body) }),
    });
    if (!response.ok) throw await rejection(response, 'Could not add the comment');
  },

  async linkIssues(sourceKey, targetKey, linkTypeName) {
    requireKey(sourceKey);
    requireKey(targetKey);
    const response = await api.asUser().requestJira(route`/rest/api/3/issueLink`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ type: { name: linkTypeName }, outwardIssue: { key: sourceKey }, inwardIssue: { key: targetKey } }),
    });
    if (!response.ok) throw await rejection(response, 'Could not link the issues');
  },
};

/** Reads an issue as the user. Returns null when it does not exist or the user cannot see it. */
export async function readEpic(epicKey: string): Promise<{ isEpic: boolean } | null> {
  if (!ISSUE_KEY.test(epicKey)) return null;
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${epicKey}?fields=issuetype`);
  if (!response.ok) return null;
  const data = (await response.json()) as { fields?: { issuetype?: { name?: string; hierarchyLevel?: number } } };
  const type = data.fields?.issuetype;
  return { isEpic: type?.name === 'Epic' || type?.hierarchyLevel === 1 };
}
