import { createHash } from 'node:crypto';

// Inference logs carry a hashed user id, the epic key, the outcome and a duration, and nothing
// else. They never carry event excerpts or any other user text (Requirement 13).

export interface Logger {
  info(message: string): void;
  error(message: string): void;
}

export const consoleLogger: Logger = {
  info: (message) => console.log(message),
  error: (message) => console.error(message),
};

/** A short, stable, one-way identifier for log lines. */
export function hashUser(userAccountId: string): string {
  return createHash('sha256').update(userAccountId).digest('hex').slice(0, 12);
}

export type InferenceOutcome = 'hypothesis' | 'insufficient_data' | 'opt_in_required' | 'error';

export function logInference(
  logger: Logger,
  fields: { userAccountId: string; epicKey: string; outcome: InferenceOutcome; durationMs: number },
): void {
  logger.info(
    JSON.stringify({
      event: 'inference',
      user: hashUser(fields.userAccountId),
      epic: fields.epicKey,
      outcome: fields.outcome,
      durationMs: fields.durationMs,
    }),
  );
}
