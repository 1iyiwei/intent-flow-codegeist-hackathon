import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { test } from '@fast-check/vitest';

// Sanity check that Vitest and fast-check run with the default of at least 100 iterations.
describe('test harness', () => {
  it('runs a plain test', () => {
    expect(1 + 1).toBe(2);
  });

  test.prop([fc.array(fc.integer())], { numRuns: 100 })('reversing twice returns the input', (xs) => {
    expect([...xs].reverse().reverse()).toEqual(xs);
  });
});
