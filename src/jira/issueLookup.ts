import api, { route } from '@forge/api';

const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

/**
 * Reads an issue's type and parent, as the app. Used only when a trigger payload does not say
 * which epic an issue belongs to. Returns null on any problem.
 */
export async function lookupIssue(issueKey: string): Promise<{ issueTypeName: string | null; parentKey: string | null } | null> {
  if (!ISSUE_KEY.test(issueKey)) return null; // never build a request from an unchecked key
  const response = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=issuetype,parent`);
  if (!response.ok) return null;
  const data = (await response.json()) as { fields?: { issuetype?: { name?: string }; parent?: { key?: string } } };
  return {
    issueTypeName: data.fields?.issuetype?.name ?? null,
    parentKey: data.fields?.parent?.key ?? null,
  };
}
