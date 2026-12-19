import { createReadRuntime } from '../readRuntime';
import { recordIntentAssessment } from '../rovoActions';
import type { RecordResult } from '../rovoActions';
import { accountIdFrom, logRovoCall } from './context';

// The Rovo action the agent calls to record its own conclusion. It stores a validated assessment
// and nothing else. It cannot change Jira.
export async function handler(
  payload: Record<string, unknown> & { context?: { jira?: { issueKey?: string; url?: string } } },
  context: unknown = {},
): Promise<RecordResult | { kind: 'error'; message: string }> {
  const accountId = accountIdFrom(context);
  if (!accountId) {
    logRovoCall('record-intent-assessment', payload, context, null, 'no_user');
    return { kind: 'error', message: 'No signed-in user.' };
  }
  const runtime = createReadRuntime(payload?.context?.jira?.url);
  const result = await recordIntentAssessment(runtime, accountId, payload ?? {}, payload?.context?.jira?.issueKey);
  logRovoCall('record-intent-assessment', payload, context, accountId, result.kind);
  return result;
}
