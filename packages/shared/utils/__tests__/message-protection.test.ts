import { describe, expect, it } from 'vitest';
import { MESSAGE_EFFECT_FLAGS } from '../../types/message-effect-flags.js';
import { contentStaysInMeeshy, MESSAGE_PROTECTION_SELECT } from '../message-protection.js';

describe('un contenu protégé ne sort pas de Meeshy (#9572, #26387)', () => {
  it.each([
    ['vue unique', { isViewOnce: true }],
    ['flouté', { isBlurred: true }],
    ['éphémère par sa durée', { ephemeralDuration: 30 }],
    ['éphémère par son échéance', { expiresAt: new Date() }],
    ['vue unique, par le champ d’effets seul', { effectFlags: MESSAGE_EFFECT_FLAGS.VIEW_ONCE }],
    ['flouté, par le champ d’effets seul', { effectFlags: MESSAGE_EFFECT_FLAGS.BLURRED }],
    ['éphémère après lecture, par le champ d’effets seul', { effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ }],
  ])('%s', (_name, row) => {
    expect(contentStaysInMeeshy(row)).toBe(true);
  });

  it('un message ordinaire en sort, un effet visuel ou un repos chiffré n’étant pas une protection', () => {
    expect(contentStaysInMeeshy({})).toBe(false);
    expect(contentStaysInMeeshy({ isViewOnce: false, isBlurred: false, effectFlags: 0, expiresAt: null, ephemeralDuration: null })).toBe(false);
    expect(contentStaysInMeeshy({ effectFlags: MESSAGE_EFFECT_FLAGS.CONFETTI })).toBe(false);
    expect(contentStaysInMeeshy({ isEncrypted: true })).toBe(false);
  });

  it('la sélection ramène chaque colonne que la loi lit', () => {
    const colonnes = { isViewOnce: true, isBlurred: true, effectFlags: MESSAGE_EFFECT_FLAGS.VIEW_ONCE, expiresAt: new Date(), ephemeralDuration: 30 };
    expect(Object.keys(MESSAGE_PROTECTION_SELECT).sort()).toEqual(Object.keys(colonnes).sort());
    Object.entries(colonnes).forEach(([colonne, valeur]) => expect(contentStaysInMeeshy({ [colonne]: valeur })).toBe(true));
  });
});
