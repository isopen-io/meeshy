import { describe, expect, test } from 'bun:test';

import { MEMBERSHIP_WITHHELD_CODES } from '@meeshy/shared/types/membership-withheld';

import { withheldCauseKey, withheldRetryDelay } from './membership-withheld';

/**
 * #23697 — POURQUOI UNE LEVÉE N'A PAS RENDU L'APPARTENANCE, dit dans la langue
 * du modérateur : une clé par cause, la phrase servie en repli pour un code que
 * ce client ne connaît pas encore, et le délai d'un budget en mots.
 */

describe('la cause servie a sa phrase', () => {
  test('chaque code que la levée pose elle-même a une clé', () => {
    for (const code of Object.values(MEMBERSHIP_WITHHELD_CODES)) {
      expect(withheldCauseKey(code)).not.toBeNull();
    }
  });

  test('les refus de la paire gardent leurs codes d’origine, sur deux phrases', () => {
    expect(withheldCauseKey('E2EE_DIRECT_STAYS_A_PAIR')).toBe('conversationManage.banned.withheld.pair_full');
    expect(withheldCauseKey('EXTERNAL_CONVERSATION_SINGLE_MEMBER')).toBe('conversationManage.banned.withheld.pair_full');
    expect(withheldCauseKey('E2EE_DIRECT_ALREADY_END_TO_END')).toBe('conversationManage.banned.withheld.pair_superseded');
    expect(withheldCauseKey('DIRECT_READABLE_RETURN_SUPERSEDED')).toBe('conversationManage.banned.withheld.pair_superseded');
  });

  test('un code inconnu n’a pas de clé : la phrase servie s’affiche', () => {
    expect(withheldCauseKey('A_FUTURE_CAUSE')).toBeNull();
  });
});

describe('le délai d’un budget', () => {
  test('rien à dire sans délai, ou pour un délai nul', () => {
    expect(withheldRetryDelay('fr', undefined)).toBeNull();
    expect(withheldRetryDelay('fr', 0)).toBeNull();
    expect(withheldRetryDelay('fr', -3)).toBeNull();
  });

  test('moins d’une minute se dit en secondes', () => {
    expect(withheldRetryDelay('en', 42)).toBe('42 seconds');
  });

  test('les minutes s’arrondissent au-dessus, pour ne jamais inviter trop tôt', () => {
    expect(withheldRetryDelay('en', 61)).toBe('2 minutes');
    expect(withheldRetryDelay('fr', 600)).toBe('10 minutes');
  });

  test('au-delà d’une heure, en heures arrondies au-dessus', () => {
    expect(withheldRetryDelay('en', 3601)).toBe('2 hours');
  });
});
