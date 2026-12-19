import { createReadRuntime } from '../readRuntime';
import { recordIntentAssessment } from '../rovoActions';
import type { RecordResult } from '../rovoActions';

// The Rovo action the agent calls to record its own conclusion. It stores a validated assessment
// and nothing else. It cannot change Jira.
export async function handler(
  payload: Record<string, unknown> & { context?: { jira?: { issueKey?: string; url?: string } } },
  context: { accountId?: string } = {},
): Promise<RecordResult | { kind: 'error'; message: string }> {
  if (!context.accountId) return { kind: 'error', message: 'No signed-in user.' };
  const runtime = createReadRuntime(payload?.context?.jira?.url);
  return recordIntentAssessment(runtime, context.accountId, payload ?? {}, payload?.context?.jira?.issueKey);
}
