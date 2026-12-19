import { createReadRuntime } from '../readRuntime';
import { getIntentContext } from '../rovoActions';
import type { IntentContext } from '../rovoActions';

// The Rovo action the agent calls to read what Intent Flow knows about an epic.
// The model chooses the inputs, so they are not trusted: the user comes from the platform's
// context argument, and the epic is checked against Jira as that user.
export async function handler(
  payload: { epicKey?: string; context?: { jira?: { issueKey?: string; url?: string } } },
  context: { accountId?: string } = {},
): Promise<IntentContext | { kind: 'error'; message: string }> {
  if (!context.accountId) return { kind: 'error', message: 'No signed-in user.' };
  const runtime = createReadRuntime(payload?.context?.jira?.url);
  return getIntentContext(runtime, context.accountId, payload?.epicKey, payload?.context?.jira?.issueKey);
}
