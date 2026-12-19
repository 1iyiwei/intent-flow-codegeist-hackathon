import { describe, expect, it, vi } from 'vitest';
import { accountIdFrom, logRovoCall } from '../src/rovo/context';
import { hashUser } from '../src/logging';

describe('accountIdFrom', () => {
  it('finds the account id where the platform puts it, and in the likely alternatives', () => {
    expect(accountIdFrom({ accountId: 'u1' })).toBe('u1');
    expect(accountIdFrom({ principal: { accountId: 'u2' } })).toBe('u2');
    expect(accountIdFrom({ user: { accountId: 'u3' } })).toBe('u3');
  });

  it('returns null when there is no usable id', () => {
    for (const bad of [undefined, null, 'text', 42, [], {}, { accountId: '' }, { accountId: 7 }, { principal: 'x' }]) {
      expect(accountIdFrom(bad)).toBeNull();
    }
  });
});

describe('logRovoCall', () => {
  it('logs names and the outcome, never the inputs or the raw user id', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    logRovoCall(
      'get-intent-context',
      { epicKey: 'SECRET-EPIC-KEY', context: { jira: { issueKey: 'X-1' } } },
      { accountId: 'raw-account-id', installContext: 'ari:cloud:jira::site/abc' },
      'raw-account-id',
      'context',
    );
    const line = String(spy.mock.calls[0][0]);
    spy.mockRestore();
    expect(JSON.parse(line)).toMatchObject({
      event: 'rovo_action',
      action: 'get-intent-context',
      outcome: 'context',
      user: hashUser('raw-account-id'),
      installContext: 'ari:cloud:jira::site/abc',
      contextKeys: ['accountId', 'installContext'],
      payloadKeys: ['context', 'epicKey'],
      hasPageContext: true,
    });
    expect(line).not.toContain('SECRET-EPIC-KEY');
    expect(line).not.toContain('raw-account-id');
  });
});
