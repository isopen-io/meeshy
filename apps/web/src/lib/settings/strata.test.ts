import { describe, expect, test } from 'bun:test';

import { ANNEX_SETTINGS, annexUnfoldedFor, SETTINGS_BLOCKS, settingsBlocksIn } from './strata';

/**
 * LES RÉGLAGES EN DEUX STRATES (#18593, jumelle web de #18589) — la loi de
 * `SettingsLayout.swift` : la vie de Meeshy en haut, les annexes sous un pli,
 * la session puis la suppression du compte en pied.
 */

const IOS_ORDER = [
  'account',
  'notifications',
  'agent',
  'appearance',
  'messages',
  'voice',
  'transcription',
  'media',
  'interfaceFeatures',
  'dataStorage',
  'help',
  'about',
  'session',
  'deleteAccount',
] as const;

describe('la loi des Réglages', () => {
  test('les blocs suivent l’ordre d’iOS ; seuls manquent ceux sans destination web', () => {
    const ids = SETTINGS_BLOCKS.map((block) => block.id);
    expect(ids).toEqual(['account', 'notifications', 'agent', 'appearance', 'messages', 'voice', 'media', 'interfaceFeatures', 'dataStorage', 'about', 'session', 'deleteAccount']);
    const positions = ids.map((id) => IOS_ORDER.indexOf(id));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  test('la vie précède l’annexe, l’annexe précède le pied', () => {
    const rank = { life: 0, annex: 1, footer: 2 } as const;
    const ranks = SETTINGS_BLOCKS.map((block) => rank[block.stratum]);
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
    expect(settingsBlocksIn('annex').map((block) => block.id)).toEqual(['interfaceFeatures', 'dataStorage', 'about']);
  });

  test('chaque bloc apparaît une fois, et la suppression du compte est le dernier', () => {
    const ids = SETTINGS_BLOCKS.map((block) => block.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.at(-1)).toBe('deleteAccount');
  });

  test('plus aucun bloc qui renseigne : ni outils, ni statistiques, ni packs à part', () => {
    const ids: readonly string[] = SETTINGS_BLOCKS.map((block) => block.id);
    for (const gone of ['tools', 'stats', 'packs', 'data']) expect(ids).not.toContain(gone);
  });
});

describe('le pli des annexes', () => {
  test('replié par défaut, il se déplie pour un réglage désigné qui vit en annexe', () => {
    expect(ANNEX_SETTINGS).toContain('deviceTranslation');
    expect(annexUnfoldedFor(false, null)).toBe(false);
    expect(annexUnfoldedFor(false, 'deviceTranslation')).toBe(true);
    expect(annexUnfoldedFor(false, 'pushEnabled')).toBe(false);
  });

  test('« Réponses suggérées » vit dans la vie de Meeshy, bloc Messages : on la trouve sans déplier le pli (#22911)', () => {
    expect(settingsBlocksIn('life').map((block) => block.id)).toContain('messages');
    expect(ANNEX_SETTINGS).not.toContain('suggestedRepliesEnabled');
    expect(annexUnfoldedFor(false, 'suggestedRepliesEnabled')).toBe(false);
  });

  test('il ne se replie jamais de lui-même', () => {
    expect(annexUnfoldedFor(true, null)).toBe(true);
    expect(annexUnfoldedFor(true, 'pushEnabled')).toBe(true);
  });
});
