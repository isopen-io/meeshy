import { describe, expect, test } from 'bun:test';

import { POLL_LIMITS } from '@meeshy/shared/types/poll-limits';

import { pollDraftVerdict, pollIsOpen, pollPercent, pollShare, toggleChoice } from './poll-view';

/** #12639 — les lois PURES de la bulle et du composeur de sondage. */

describe('pollShare', () => {
  test('la part d’une option parmi les votants, arrondie ; aucun votant ⇒ 0', () => {
    expect(pollShare(1, 3)).toBe(33);
    expect(pollShare(2, 3)).toBe(67);
    expect(pollShare(0, 0)).toBe(0);
  });
});

describe('pollPercent', () => {
  test('la part se dit dans la langue de l’interface', () => {
    expect(pollPercent(33, 'en')).toBe('33%');
    expect(pollPercent(33, 'fr')).toBe('33\u00a0%');
  });
});

describe('toggleChoice', () => {
  test('choix unique : toucher une option la choisit seule ; la retoucher retire le vote', () => {
    expect(toggleChoice([], 'o2', false)).toEqual(['o2']);
    expect(toggleChoice(['o1'], 'o2', false)).toEqual(['o2']);
    expect(toggleChoice(['o2'], 'o2', false)).toEqual([]);
  });

  test('choix multiple : chaque option se coche et se décoche', () => {
    expect(toggleChoice(['o1'], 'o2', true)).toEqual(['o1', 'o2']);
    expect(toggleChoice(['o1', 'o2'], 'o1', true)).toEqual(['o2']);
  });
});

describe('pollIsOpen', () => {
  const now = new Date('2026-11-30T12:00:00.000Z');
  test('ouvert tant qu’il n’est ni fermé ni échu', () => {
    expect(pollIsOpen({ closedAt: null, closesAt: null }, now)).toBe(true);
    expect(pollIsOpen({ closedAt: '2026-11-30T11:00:00.000Z', closesAt: null }, now)).toBe(false);
    expect(pollIsOpen({ closedAt: null, closesAt: '2026-11-30T11:59:59.000Z' }, now)).toBe(false);
    expect(pollIsOpen({ closedAt: null, closesAt: '2026-11-30T13:00:00.000Z' }, now)).toBe(true);
  });
});

describe('pollDraftVerdict — ce que la passerelle acceptera', () => {
  test('une question et deux options distinctes : prêt, options nettoyées et vides retirées', () => {
    expect(pollDraftVerdict({ question: ' On dîne où ? ', options: [' Ici ', 'Là', ''] })).toEqual({
      ready: true,
      duplicate: false,
      question: 'On dîne où ?',
      options: ['Ici', 'Là'],
    });
  });

  test('sans question, ou avec moins de deux options remplies : pas prêt', () => {
    expect(pollDraftVerdict({ question: '  ', options: ['Ici', 'Là'] }).ready).toBe(false);
    expect(pollDraftVerdict({ question: 'Où ?', options: ['Ici', ' '] }).ready).toBe(false);
  });

  test('deux options identiques à la casse près : pas prêt, et le doublon se dit', () => {
    expect(pollDraftVerdict({ question: 'Où ?', options: ['Ici', 'ICI'] })).toMatchObject({ ready: false, duplicate: true });
  });

  test('au-delà des bornes de la passerelle : pas prêt', () => {
    expect(pollDraftVerdict({ question: 'x'.repeat(POLL_LIMITS.questionMaxLength + 1), options: ['a', 'b'] }).ready).toBe(false);
    expect(pollDraftVerdict({ question: 'Où ?', options: ['a', 'b'.repeat(POLL_LIMITS.optionMaxLength + 1)] }).ready).toBe(false);
    const eleven = Array.from({ length: POLL_LIMITS.maxOptions + 1 }, (_, index) => `option ${index}`);
    expect(pollDraftVerdict({ question: 'Où ?', options: eleven }).ready).toBe(false);
  });
});
