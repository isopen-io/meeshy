import { describe, expect, test } from 'bun:test';

import { yieldToMain } from './yield-to-main';

describe('rendre la main au fil principal', () => {
  test('scheduler.yield sert la continuation quand le navigateur le connaît', async () => {
    const calls: string[] = [];
    const host = {
      scheduler: { yield: () => { calls.push('yield'); return Promise.resolve(); } },
      setTimeout: (callback: () => void) => { calls.push('timeout'); callback(); return 0; },
    };
    await yieldToMain(host);
    expect(calls).toEqual(['yield']);
  });

  test('sans scheduler.yield (Safari), un setTimeout(0) prend le relais', async () => {
    const delays: number[] = [];
    const host = { setTimeout: (callback: () => void, ms: number) => { delays.push(ms); callback(); return 0; } };
    await yieldToMain(host);
    expect(delays).toEqual([0]);
  });

  test('un scheduler sans yield retombe aussi sur setTimeout(0)', async () => {
    const delays: number[] = [];
    const host = { scheduler: {}, setTimeout: (callback: () => void, ms: number) => { delays.push(ms); callback(); return 0; } };
    await yieldToMain(host);
    expect(delays).toEqual([0]);
  });

  test('appelé sans hôte, il rend la main sur le fil réel', async () => {
    expect(await yieldToMain()).toBeUndefined();
  });
});
