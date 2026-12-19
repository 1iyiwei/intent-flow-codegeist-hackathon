import api, { route } from '@forge/api';

const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

/** Reads an issue as the user. Returns null when it does not exist or the user cannot see it. */
export async function readEpic(epicKey: string): Promise<{ isEpic: boolean } | null> {
  if (!ISSUE_KEY.test(epicKey)) return null;
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${epicKey}?fields=issuetype`);
  if (!response.ok) return null;
  const data = (await response.json()) as { fields?: { issuetype?: { name?: string; hierarchyLevel?: number } } };
  const type = data.fields?.issuetype;
  return { isEpic: type?.name === 'Epic' || type?.hierarchyLevel === 1 };
}
