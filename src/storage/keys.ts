// Storage key layout. Forge limits keys to 500 characters, so every key is checked here.
// Account ids, epic keys and hypothesis ids are the only variable parts, and they are
// restricted to characters that are safe in a key.

const MAX_KEY_LENGTH = 500;
const SAFE_PART = /^[A-Za-z0-9:._-]+$/;

export class InvalidKeyError extends Error {}

function part(name: string, value: string): string {
  if (!SAFE_PART.test(value)) {
    throw new InvalidKeyError(`Unsafe characters in ${name}`);
  }
  return value;
}

function checked(key: string): string {
  if (key.length > MAX_KEY_LENGTH) {
    throw new InvalidKeyError('Storage key is too long');
  }
  return key;
}

export const consentKey = (userAccountId: string) => checked(`consent:${part('userAccountId', userAccountId)}`);

export const eventsKey = (userAccountId: string) => checked(`events:${part('userAccountId', userAccountId)}`);

export const hypothesisKey = (userAccountId: string, epicKey: string) =>
  checked(`hypothesis:${part('userAccountId', userAccountId)}:${part('epicKey', epicKey)}`);

export const assessmentKey = (userAccountId: string, epicKey: string) =>
  checked(`assessment:${part('userAccountId', userAccountId)}:${part('epicKey', epicKey)}`);

export const appliedKey = (hypothesisId: string, actionType: string) =>
  checked(`applied:${part('hypothesisId', hypothesisId)}:${part('actionType', actionType)}`);

/** Prefixes used to delete all of one user's hypotheses and assessments on opt-out. */
export const hypothesisPrefix = (userAccountId: string) => `hypothesis:${part('userAccountId', userAccountId)}:`;
export const assessmentPrefix = (userAccountId: string) => `assessment:${part('userAccountId', userAccountId)}:`;
