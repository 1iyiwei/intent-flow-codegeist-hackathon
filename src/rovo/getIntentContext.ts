import { createReadRuntime } from '../readRuntime';
import { getIntentContext } from '../rovoActions';
import type { IntentContext } from '../rovoActions';
import { accountIdFrom, logRovoCall } from './context';

// The Rovo action the agent calls to read what Intent Flow knows about an epic.
// The model chooses the inputs, so they are not trusted: the user comes from the platform's
// context argument, and the epic is checked against Jira as that user.
export async function handler(
  payload: { epicKey?: string; context?: { jira?: { issueKey?: string; url?: string } } },
  context: unknown = {},
): Promise<IntentContext | { kind: 'error'; message: string }> {
  const accountId = accountIdFrom(context);
  if (!accountId) {
    logRovoCall('get-intent-context', payload, context, null, 'no_user');
    return { kind: 'error', message: 'No signed-in user.' };
  }
  const runtime = createReadRuntime(payload?.context?.jira?.url);
  const result = await getIntentContext(runtime, accountId, payload?.epicKey, payload?.context?.jira?.issueKey);
  logRovoCall('get-intent-context', payload, context, accountId, result.kind);
  return result;
}
