import { describe, expect, test } from 'bun:test';

import { suggestedRepliesEnabledIn } from './setting';

describe('suggestedRepliesEnabledIn', () => {
  test('ACTIVÉ quand rien n’est lu, quand la clé manque ou quand elle vaut vrai ; coupé sur `false` seulement', () => {
    expect(suggestedRepliesEnabledIn(undefined)).toBe(true);
    expect(suggestedRepliesEnabledIn({})).toBe(true);
    expect(suggestedRepliesEnabledIn({ suggestedRepliesEnabled: true })).toBe(true);
    expect(suggestedRepliesEnabledIn({ suggestedRepliesEnabled: false })).toBe(false);
  });
});
