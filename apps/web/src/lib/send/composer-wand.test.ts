import { describe, expect, test } from 'bun:test';

import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';

import {
  EMPTY_WAND_COMBO,
  WAND_APPEARANCES,
  WAND_CONTINUOUS,
  WAND_DEFAULT_EPHEMERAL_SECONDS,
  WAND_OFFER_EVERYTHING,
  WAND_PROTECTIONS,
  WAND_RECENT_LIMIT,
  comboCount,
  comboGlyph,
  comboOf,
  protectionOfCombo,
  recordedRecents,
  showsOptionsBar,
  toggledCombo,
  wandRows,
  withEphemeralSeconds,
  type WandCombo,
} from './composer-wand';
import { WAND_RECENTS_PREFIX, createWandRecentsStore, wandRecentsScopeOf } from './wand-recents-store';

/**
 * LA BAGUETTE : UN MENU D'EFFETS À SOUS-MENUS (#24424, § E de
 * `docs/product/barre-de-saisie-une-ligne/README.md`) — jumelle de
 * `ComposerWandMenu.swift`.
 */

const combo = (overrides: Partial<WandCombo> = {}): WandCombo => ({ ...EMPTY_WAND_COMBO, ...overrides });
const NO_LOCKS = { ephemeral: false, blurred: false } as const;
const ids = (effects: readonly { readonly id: string }[]) => effects.map((effect) => effect.id);

describe('la racine du menu (E1, E2)', () => {
  test('Protection se coche sur place, puis Apparition › et En continu ›, sans « Tout effacer » au repos', () => {
    const rows = wandRows({ page: 'root', current: EMPTY_WAND_COMBO, recents: [], offer: WAND_OFFER_EVERYTHING, locks: NO_LOCKS });
    expect(rows.map((row) => row.kind)).toEqual(['header', 'toggle', 'toggle', 'toggle', 'submenu', 'submenu']);
    expect(ids(WAND_PROTECTIONS)).toEqual(['ephemeral', 'blurred', 'viewOnce']);
  });

  test('« Récemment ici › » paraît quand une combinaison a déjà servi, « Tout effacer » quand un effet est coché', () => {
    const armed = combo({ flags: MESSAGE_EFFECT_FLAGS.BLURRED });
    const rows = wandRows({ page: 'root', current: armed, recents: [armed], offer: WAND_OFFER_EVERYTHING, locks: NO_LOCKS });
    expect(rows.slice(-2)).toEqual([{ kind: 'submenu', page: 'recent', armed: 0 }, { kind: 'clearAll' }]);
  });

  test('chaque sous-menu dit combien de ses effets sont armés', () => {
    const armed = combo({ flags: MESSAGE_EFFECT_FLAGS.SHAKE | MESSAGE_EFFECT_FLAGS.ZOOM | MESSAGE_EFFECT_FLAGS.GLOW });
    const rows = wandRows({ page: 'root', current: armed, recents: [], offer: WAND_OFFER_EVERYTHING, locks: NO_LOCKS });
    expect(rows.filter((row) => row.kind === 'submenu')).toEqual([
      { kind: 'submenu', page: 'appearance', armed: 2 },
      { kind: 'submenu', page: 'continuous', armed: 1 },
    ]);
  });

  test('chaque effet porte son icône, et chaque icône est distincte', () => {
    const all = [...WAND_PROTECTIONS, ...WAND_APPEARANCES, ...WAND_CONTINUOUS];
    expect(all.every((effect) => effect.glyph.length > 0)).toBe(true);
    expect(new Set(all.map((effect) => effect.glyph)).size).toBe(all.length);
  });

  test('un effet que l’hôte n’offre pas n’a pas de ligne, et un sous-menu vide disparaît', () => {
    const rows = wandRows({
      page: 'root',
      current: EMPTY_WAND_COMBO,
      recents: [],
      offer: { ...WAND_OFFER_EVERYTHING, ephemeral: false, appearance: false },
      locks: NO_LOCKS,
    });
    expect(rows).toEqual([
      { kind: 'header' },
      { kind: 'toggle', effect: WAND_PROTECTIONS[1], checked: false, locked: false },
      { kind: 'toggle', effect: WAND_PROTECTIONS[2], checked: false, locked: false },
      { kind: 'submenu', page: 'continuous', armed: 0 },
    ]);
  });

  test('ce que la citation impose reste coché et verrouillé (#8557)', () => {
    const rows = wandRows({
      page: 'root',
      current: combo({ ephemeralSeconds: 60 }),
      recents: [],
      offer: WAND_OFFER_EVERYTHING,
      locks: { ephemeral: true, blurred: false },
    });
    expect(rows[1]).toEqual({ kind: 'toggle', effect: WAND_PROTECTIONS[0], checked: true, locked: true });
  });
});

describe('les sous-menus ont un retour (E1)', () => {
  test('Apparition : retour puis les six effets d’entrée', () => {
    const rows = wandRows({ page: 'appearance', current: EMPTY_WAND_COMBO, recents: [], offer: WAND_OFFER_EVERYTHING, locks: NO_LOCKS });
    expect(rows[0]).toEqual({ kind: 'back' });
    expect(rows).toHaveLength(1 + WAND_APPEARANCES.length);
    expect(WAND_APPEARANCES).toHaveLength(6);
    expect(WAND_CONTINUOUS).toHaveLength(4);
  });

  test('Récemment ici : retour puis au plus trois combinaisons non vides', () => {
    const recents = [1, 2, 3, 4].map((n) => combo({ flags: MESSAGE_EFFECT_FLAGS.SHAKE * n }));
    const rows = wandRows({ page: 'recent', current: EMPTY_WAND_COMBO, recents: [EMPTY_WAND_COMBO, ...recents], offer: WAND_OFFER_EVERYTHING, locks: NO_LOCKS });
    expect(rows).toEqual([{ kind: 'back' }, ...recents.slice(0, WAND_RECENT_LIMIT).map((c) => ({ kind: 'recent' as const, combo: c }))]);
  });
});

describe('cocher un effet (E1, E3)', () => {
  test('cocher Éphémère arme la durée par défaut ; décocher la retire', () => {
    const armed = toggledCombo(WAND_PROTECTIONS[0]!, EMPTY_WAND_COMBO);
    expect(armed.ephemeralSeconds).toBe(WAND_DEFAULT_EPHEMERAL_SECONDS);
    expect(toggledCombo(WAND_PROTECTIONS[0]!, armed).ephemeralSeconds).toBeNull();
  });

  test('flou et vue unique s’excluent', () => {
    const blurred = toggledCombo(WAND_PROTECTIONS[1]!, EMPTY_WAND_COMBO);
    const viewOnce = toggledCombo(WAND_PROTECTIONS[2]!, blurred);
    expect(viewOnce.flags & MESSAGE_EFFECT_FLAGS.BLURRED).toBe(0);
    expect(viewOnce.flags & MESSAGE_EFFECT_FLAGS.VIEW_ONCE).toBe(MESSAGE_EFFECT_FLAGS.VIEW_ONCE);
  });

  test('seul l’éphémère a une barre d’options, tant que le menu est ouvert', () => {
    expect(showsOptionsBar({ menuOpen: true, current: combo({ ephemeralSeconds: 60 }) })).toBe(true);
    expect(showsOptionsBar({ menuOpen: false, current: combo({ ephemeralSeconds: 60 }) })).toBe(false);
    expect(showsOptionsBar({ menuOpen: true, current: combo({ flags: MESSAGE_EFFECT_FLAGS.SHAKE }) })).toBe(false);
  });

  test('la barre d’options change la durée sans toucher au reste', () => {
    const next = withEphemeralSeconds(combo({ ephemeralSeconds: 15, flags: MESSAGE_EFFECT_FLAGS.GLOW }), 3600);
    expect(next).toEqual(combo({ ephemeralSeconds: 3600, flags: MESSAGE_EFFECT_FLAGS.GLOW }));
  });
});

describe('le compte et l’icône de la baguette (E2, E5)', () => {
  test('l’éphémère compte pour un, chaque effet pour un', () => {
    expect(comboCount(EMPTY_WAND_COMBO)).toBe(0);
    expect(comboCount(combo({ ephemeralSeconds: 0, flags: MESSAGE_EFFECT_FLAGS.BLURRED | MESSAGE_EFFECT_FLAGS.SHAKE }))).toBe(3);
  });

  test('une combinaison prend l’icône de son premier effet, dans l’ordre du menu', () => {
    expect(comboGlyph(combo({ flags: MESSAGE_EFFECT_FLAGS.GLOW | MESSAGE_EFFECT_FLAGS.SHAKE }))).toBe(WAND_APPEARANCES[0]!.glyph);
    expect(comboGlyph(combo({ ephemeralSeconds: 15, flags: MESSAGE_EFFECT_FLAGS.GLOW }))).toBe(WAND_PROTECTIONS[0]!.glyph);
  });
});

describe('la protection du composeur et la combinaison se traduisent sans perte', () => {
  test('aller-retour', () => {
    const protection = { ephemeralSeconds: 300, viewOnce: true, effectFlags: MESSAGE_EFFECT_FLAGS.CONFETTI } as const;
    expect(protectionOfCombo(comboOf(protection))).toEqual(protection);
    expect(protectionOfCombo(EMPTY_WAND_COMBO)).toEqual({});
  });

  test('un bit de cycle de vie égaré dans les effets n’entre pas dans la combinaison', () => {
    expect(comboOf({ effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL | MESSAGE_EFFECT_FLAGS.SHAKE })).toEqual(combo({ flags: MESSAGE_EFFECT_FLAGS.SHAKE }));
  });
});

describe('les combinaisons récentes, gardées sur l’appareil, par conversation (E4, E6)', () => {
  test('la dernière envoyée passe en tête, sans doublon, trois au plus ; une vide ne compte pas', () => {
    const a = combo({ flags: MESSAGE_EFFECT_FLAGS.SHAKE });
    const b = combo({ ephemeralSeconds: 60 });
    const c = combo({ flags: MESSAGE_EFFECT_FLAGS.GLOW });
    const d = combo({ flags: MESSAGE_EFFECT_FLAGS.BLURRED });
    expect(recordedRecents(a, [b, a, c])).toEqual([a, b, c]);
    expect(recordedRecents(d, [a, b, c])).toEqual([d, a, b]);
    expect(recordedRecents(EMPTY_WAND_COMBO, [a])).toEqual([a]);
  });

  test('chaque conversation garde les siennes, et une valeur illisible rend une liste vide', () => {
    const storage = new Map<string, string>();
    const store = createWandRecentsStore({
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => void storage.set(key, value),
    });
    const a = combo({ flags: MESSAGE_EFFECT_FLAGS.SHAKE });
    store.record(a, 'conv-1');
    expect(store.recents('conv-1')).toEqual([a]);
    expect(store.recents('conv-2')).toEqual([]);
    storage.set(`${WAND_RECENTS_PREFIX}conv-3`, '{pas du json');
    expect(store.recents('conv-3')).toEqual([]);
    storage.set(`${WAND_RECENTS_PREFIX}conv-4`, JSON.stringify([{ flags: 'x' }, { flags: 2, ephemeralSeconds: null }]));
    expect(store.recents('conv-4')).toEqual([combo({ flags: 2 })]);
  });

  test('la clé porte le compte du lecteur, sous le préfixe que la déconnexion purge : un autre compte ne lit rien', () => {
    const storage = new Map<string, string>();
    const store = createWandRecentsStore({
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => void storage.set(key, value),
    });
    const alice = wandRecentsScopeOf({ viewerId: 'a1', conversationId: 'c1' });
    const bob = wandRecentsScopeOf({ viewerId: 'b2', conversationId: 'c1' });
    store.record(combo({ flags: MESSAGE_EFFECT_FLAGS.BLURRED }), alice);
    expect([...storage.keys()]).toEqual(['meeshy.composer-wand.u_a1.c1']);
    expect(store.recents(bob)).toEqual([]);
    expect(wandRecentsScopeOf({ viewerId: null, conversationId: 'c1' })).toBe('local.c1');
  });
});

describe('les dix effets de la baguette sont ceux du site unique (`lib/effects.ts`)', () => {
  test('Apparition puis En continu, dans l’ordre d’iOS', async () => {
    const { DECORATIVE_EFFECTS } = await import('@/lib/effects');
    expect([...WAND_APPEARANCES, ...WAND_CONTINUOUS].map((effect) => effect.flag)).toEqual(DECORATIVE_EFFECTS.map((effect) => effect.flag));
  });
});
