import { hashUser } from '../logging';

// Helpers for the two Rovo action handlers. Nothing here can change Jira.

type Json = Record<string, unknown>;
const obj = (value: unknown): Json | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null);

/**
 * The signed-in user's account id from the context the platform passes to an action. It is read
 * from the platform's argument and never from the inputs the model chose. On a live site the
 * context had the keys installContext, installation, principal and workspaceId, and no top-level
 * accountId, so the id is in principal. The other places are kept only as a fallback.
 */
export function accountIdFrom(context: unknown): string | null {
  const c = obj(context);
  if (!c) return null;
  const candidates = [c.accountId, obj(c.principal)?.accountId, obj(c.user)?.accountId, obj(c.principal)?.id];
  const found = candidates.find((value): value is string => typeof value === 'string' && value.length > 0);
  return found ?? null;
}

/**
 * One log line per action call, with names and outcomes only: which keys the platform sent, which
 * installation ran the function, and the result. Never the model's inputs or any user text.
 */
export function logRovoCall(
  action: string,
  payload: unknown,
  context: unknown,
  accountId: string | null,
  outcome: string,
): void {
  const c = obj(context);
  console.log(
    JSON.stringify({
      event: 'rovo_action',
      action,
      outcome,
      user: accountId ? hashUser(accountId) : null,
      installContext: typeof c?.installContext === 'string' ? c.installContext : null,
      contextKeys: c ? Object.keys(c).sort() : null,
      payloadKeys: obj(payload) ? Object.keys(obj(payload)!).sort() : null,
      hasPageContext: obj(obj(payload)?.context)?.jira !== undefined,
    }),
  );
}
