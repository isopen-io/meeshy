import { describe, expect, test } from 'bun:test';

import type { ConversationFlags } from '@/lib/api/preferences';

import {
  ROW_SWIPE_CELL,
  ROW_SWIPE_EDGES,
  ROW_SWIPE_MAX_ACTIONS,
  ROW_SWIPE_STRETCH_LIMIT,
  ROW_SWIPE_YIELDS,
  conversationRowSwipeSides,
  rowSwipeArmed,
  rowSwipeEngages,
  rowSwipeFullDistance,
  rowSwipePaint,
  rowSwipeProgress,
  rowSwipeOffset,
  rowSwipeSettle,
  rowSwipeWidths,
} from './conversation-row-swipe';
import { rowConversationActions, rowMenuItems } from './row-actions';

/**
 * **LA LOI DU BALAYAGE D'UNE LIGNE DE CONVERSATION** (#10580) — les côtés et
 * leurs actions selon l'état de la ligne, puis la géométrie du geste, alignée
 * sur `SwipeableRow.swift`.
 */
const flags = (partial: Partial<ConversationFlags> = {}): ConversationFlags => ({
  isPinned: false,
  isMuted: false,
  isArchived: false,
  ...partial,
});

const idsOf = (items: readonly { readonly id: string }[]) => items.map((item) => item.id);

const EVERY_STATE = [true, false].flatMap((isPinned) =>
  [true, false].flatMap((isMuted) =>
    [true, false].flatMap((isArchived) =>
      [true, false].flatMap((archiveLocked) =>
        [true, false].flatMap((unread) =>
          [true, false].map((canDelete) => ({ flags: flags({ isPinned, isMuted, isArchived, archiveLocked }), unread, canDelete, language: 'fr' as const })),
        ),
      ),
    ),
  ),
);

describe('conversationRowSwipeSides — les côtés et leurs actions', () => {
  test('#17243 — bord de début : épingler seul ; bord de fin : archiver, lu — ni sourdine ni suppression au balayage', () => {
    const sides = conversationRowSwipeSides({ flags: flags(), unread: true, canDelete: true, language: 'fr' });
    expect(idsOf(sides.leading)).toEqual(['pin']);
    expect(idsOf(sides.trailing)).toEqual(['archive', 'read']);
  });

  test('aucun côté ne porte plus de 3 actions, dans AUCUN état — ni la table qui les déclare', () => {
    expect(ROW_SWIPE_MAX_ACTIONS).toBe(3);
    expect(ROW_SWIPE_EDGES.leading.length).toBeLessThanOrEqual(ROW_SWIPE_MAX_ACTIONS);
    expect(ROW_SWIPE_EDGES.trailing.filter((id) => id !== ROW_SWIPE_YIELDS).length).toBeLessThanOrEqual(ROW_SWIPE_MAX_ACTIONS);
    for (const state of EVERY_STATE) {
      const sides = conversationRowSwipeSides(state);
      expect(sides.leading.length).toBeLessThanOrEqual(ROW_SWIPE_MAX_ACTIONS);
      expect(sides.trailing.length).toBeLessThanOrEqual(ROW_SWIPE_MAX_ACTIONS);
    }
  });

  test('les libellés et les glyphes sont CEUX du menu de la ligne, état pour état', () => {
    for (const state of EVERY_STATE) {
      const menu = rowMenuItems(state);
      const sides = conversationRowSwipeSides(state);
      for (const item of [...sides.leading, ...sides.trailing]) {
        expect(menu.find((entry) => entry.id === item.id)).toEqual(item);
      }
    }
    const sides = conversationRowSwipeSides({ flags: flags({ isPinned: true, isMuted: true, isArchived: true }), unread: false, canDelete: true, language: 'fr' });
    expect([...sides.leading, ...sides.trailing].map((item) => item.label)).toEqual(['Désépingler', 'Désarchiver', 'Non lu']);
  });

  test('#17243 — toute action du menu se balaie, sur UN seul côté, sauf la sourdine, la suppression et « Rendre obsolète », qui restent au menu', () => {
    for (const state of EVERY_STATE) {
      const menu = idsOf(rowMenuItems(state));
      const sides = conversationRowSwipeSides(state);
      expect([...idsOf(sides.leading), ...idsOf(sides.trailing)].sort()).toEqual(menu.filter((id) => id !== 'mute' && id !== 'delete' && id !== 'obsolete').sort());
      expect(menu).toContain('mute');
      if (state.canDelete) expect(menu).toContain('delete');
    }
  });

  test('archive imposée ⇒ « Archiver » quitte le bord de fin, comme le menu', () => {
    const sides = conversationRowSwipeSides({ flags: flags({ isArchived: true, archiveLocked: true }), unread: false, canDelete: true, language: 'fr' });
    expect(idsOf(sides.trailing)).toEqual(['read']);
  });

  test('sans compte, le bord de fin ne change pas : « Supprimer » ne s’y balaie jamais', () => {
    const sides = conversationRowSwipeSides({ flags: flags(), unread: false, canDelete: false, language: 'fr' });
    expect(idsOf(sides.trailing)).toEqual(['archive', 'read']);
  });

  test('la zone d’un côté mesure 76 px par action', () => {
    const sides = conversationRowSwipeSides({ flags: flags(), unread: false, canDelete: true, language: 'fr' });
    expect(ROW_SWIPE_CELL).toBe(76);
    expect(rowSwipeWidths(sides)).toEqual({ leading: 76, trailing: 152 });
  });
});

const WIDTHS = { leading: 152, trailing: 228 };

describe('rowSwipeArmed — forcer le balayage déclenche l’action du bord (#26085)', () => {
  const widths = { leading: 76, trailing: 152 };

  test('le seuil est la moitié de la ligne, jamais moins que la zone + 56 px, jamais plus de 280 px pour une petite zone', () => {
    expect(rowSwipeFullDistance({ zone: 152, rowWidth: 440 })).toBe(220);
    expect(rowSwipeFullDistance({ zone: 152, rowWidth: 320 })).toBe(208);
    expect(rowSwipeFullDistance({ zone: 76, rowWidth: 1000 })).toBe(280);
  });

  test('armé au seuil, du côté balayé, et désarmé dès qu’on revient en deçà', () => {
    const armed = (dx: number, base = 0) => rowSwipeArmed({ base, dx, widths, rowWidth: 440 });
    expect(armed(-219)).toBeNull();
    expect(armed(-220)).toBe('trailing');
    expect(armed(220)).toBe('leading');
    expect(armed(-68, -152)).toBe('trailing');
  });

  test('un côté sans action ne s’arme jamais', () => {
    expect(rowSwipeArmed({ base: 0, dx: 900, widths: { leading: 0, trailing: 152 }, rowWidth: 440 })).toBeNull();
  });
});

describe('rowSwipeEngages — la dominante horizontale', () => {
  test('un glissé horizontal franc engage, dans les deux sens', () => {
    expect(rowSwipeEngages(40, 4)).toBe(true);
    expect(rowSwipeEngages(-40, -4)).toBe(true);
  });

  test('un geste vertical, ou trop court, appartient au défilement', () => {
    expect(rowSwipeEngages(10, 80)).toBe(false);
    expect(rowSwipeEngages(40, 40)).toBe(false);
    expect(rowSwipeEngages(12, 0)).toBe(false);
  });
});

describe('rowSwipeOffset — la ligne suit le doigt, puis l’élastique', () => {
  test('1:1 dans la zone d’actions, des deux côtés', () => {
    expect(rowSwipeOffset({ base: 0, dx: 60, widths: WIDTHS })).toBe(60);
    expect(rowSwipeOffset({ base: 0, dx: -200, widths: WIDTHS })).toBe(-200);
  });

  test('#26778 — passé les boutons, elle cède de moins en moins, et jamais plus que la limite', () => {
    const past = [0, 50, 100, 200, 300].map((dx) => rowSwipeOffset({ base: 0, dx: WIDTHS.leading + dx, widths: WIDTHS }) - WIDTHS.leading);
    expect(past[0]).toBe(0);
    expect(past.slice(1).every((value, index) => value > past[index]!)).toBe(true);
    expect(past[2]! - past[1]!).toBeLessThan(past[1]!);
    expect(rowSwipeOffset({ base: 0, dx: -5000, widths: WIDTHS })).toBeGreaterThan(-(WIDTHS.trailing + ROW_SWIPE_STRETCH_LIMIT));
  });

  test('#26778 — quand le balayage complet s’arme, la ligne a à peine dépassé ses boutons', () => {
    const widths = { leading: 76, trailing: 0 };
    const finger = rowSwipeFullDistance({ zone: 76, rowWidth: 390 });
    expect(rowSwipeArmed({ base: 0, dx: finger, widths, rowWidth: 390 })).toBe('leading');
    expect(rowSwipeOffset({ base: 0, dx: finger, widths }) - 76).toBeLessThan(25);
  });

  test('un côté sans action ne s’ouvre pas : il résiste dès le premier pixel', () => {
    expect(rowSwipeOffset({ base: 0, dx: 60, widths: { leading: 0, trailing: 228 } })).toBeLessThan(15);
    expect(rowSwipeOffset({ base: 0, dx: -60, widths: { leading: 152, trailing: 0 } })).toBeGreaterThan(-15);
  });

  test('depuis une ligne ouverte, le geste part de sa position', () => {
    expect(rowSwipeOffset({ base: -228, dx: 100, widths: WIDTHS })).toBe(-128);
    expect(rowSwipeOffset({ base: 152, dx: -152, widths: WIDTHS })).toBe(0);
  });
});

describe('rowSwipeSettle — où la ligne se pose au relâcher', () => {
  const settle = (base: number, dx: number, velocity = 0) => rowSwipeSettle({ base, dx, velocity, widths: WIDTHS });

  test('fermée : elle s’ouvre au-delà de 35 % de la zone, du côté balayé', () => {
    expect(settle(0, 54)).toBe(152);
    expect(settle(0, 53)).toBe(0);
    expect(settle(0, -80)).toBe(-228);
    expect(settle(0, -79)).toBe(0);
  });

  test('fermée : un coup sec l’ouvre avant le seuil, pas un effleurement', () => {
    expect(settle(0, 30, 600)).toBe(152);
    expect(settle(0, -30, -600)).toBe(-228);
    expect(settle(0, 15, 600)).toBe(0);
    expect(settle(0, 30, 300)).toBe(0);
  });

  test('un côté sans action ne s’ouvre jamais', () => {
    expect(rowSwipeSettle({ base: 0, dx: 300, velocity: 900, widths: { leading: 0, trailing: 228 } })).toBe(0);
  });

  test('ouverte : le geste inverse la referme au-delà de 35 %, ou d’un coup sec', () => {
    expect(settle(152, -54)).toBe(0);
    expect(settle(152, -40)).toBe(152);
    expect(settle(152, -12, -600)).toBe(0);
    expect(settle(-228, 80)).toBe(0);
    expect(settle(-228, 60)).toBe(-228);
    expect(settle(-228, 12, 600)).toBe(0);
  });

  test('ouverte : continuer dans le même sens la laisse ouverte', () => {
    expect(settle(152, 80)).toBe(152);
    expect(settle(-228, -80)).toBe(-228);
  });
});

describe('rowSwipePaint — le décalage voyage en `translate`, jamais en largeur (#11314)', () => {
  test('LTR : tirer vers la droite découvre le bord de DÉBUT, caché à gauche (−100 %)', () => {
    expect(rowSwipePaint({ offset: 40, sign: 1 })).toEqual({ swipe: '40px', reveal: '40px', hide: '-100%' });
  });

  test('LTR : tirer vers la gauche découvre le bord de FIN, caché à droite (+100 %)', () => {
    expect(rowSwipePaint({ offset: -40, sign: 1 })).toEqual({ swipe: '-40px', reveal: '40px', hide: '100%' });
  });

  test('RTL : le signe physique s’inverse, et le côté caché avec lui', () => {
    expect(rowSwipePaint({ offset: 40, sign: -1 })).toEqual({ swipe: '-40px', reveal: '40px', hide: '100%' });
    expect(rowSwipePaint({ offset: -40, sign: -1 })).toEqual({ swipe: '40px', reveal: '40px', hide: '-100%' });
  });

  test('au retour à zéro le côté caché ne change pas : la fermeture glisse vers SON bord', () => {
    expect(rowSwipePaint({ offset: 0, sign: 1 }).hide).toBeNull();
  });
});

describe('conversationRowSwipeSides — #17243 : « Rendre obsolète » et « Supprimer » vivent au menu seulement', () => {
  const viewer = { id: 'me', hasAccount: true, isAnonymous: false, platformRole: null };
  const actionsFor = (conversation: Parameters<typeof rowConversationActions>[0]['conversation']) => rowConversationActions({ conversation, viewer });

  test('même accordé par le serveur, « Rendre obsolète » ne se balaie pas : le bord de fin garde archiver et lu', () => {
    const state = { flags: flags(), unread: true, canDelete: true, language: 'fr' as const, actions: actionsFor({ type: 'group', currentUserRole: 'admin' }) };
    const sides = conversationRowSwipeSides(state);
    expect(idsOf(sides.leading)).toEqual(['pin']);
    expect(idsOf(sides.trailing)).toEqual(['archive', 'read']);
    expect(idsOf(rowMenuItems(state))).toContain('obsolete');
    expect(idsOf(rowMenuItems(state))).toContain('delete');
  });

  test('un tête-à-tête ouvert ne le balaie pas non plus', () => {
    const sides = conversationRowSwipeSides({ flags: flags(), unread: false, canDelete: true, language: 'fr', actions: actionsFor({ type: 'direct', currentUserRole: 'member' }) });
    expect(idsOf([...sides.leading, ...sides.trailing])).not.toContain('obsolete');
  });

  test('les verdicts du rôle n’ajoutent au balayage AUCUNE entrée du menu (quitter, administrer, rendre obsolète)', () => {
    const sides = conversationRowSwipeSides({
      flags: flags(),
      unread: true,
      canDelete: true,
      language: 'fr',
      actions: rowConversationActions({ conversation: { type: 'group', currentUserRole: 'admin' }, viewer: { ...viewer, platformRole: 'ADMIN' } }),
    });
    expect(idsOf([...sides.leading, ...sides.trailing]).sort()).toEqual(['archive', 'pin', 'read']);
  });
});

describe('rowSwipeProgress — la cellule grandit et s’opacifie au fil de la révélation, comme iOS (#21704)', () => {
  const widths = { leading: 80, trailing: 160 };

  test('la part découverte de la zone du côté tiré, bornée à [0, 1]', () => {
    expect(rowSwipeProgress({ offset: 40, widths })).toBe(0.5);
    expect(rowSwipeProgress({ offset: -40, widths })).toBe(0.25);
    expect(rowSwipeProgress({ offset: 200, widths })).toBe(1);
    expect(rowSwipeProgress({ offset: 0, widths })).toBe(0);
  });

  test('un côté sans action ne grandit rien', () => {
    expect(rowSwipeProgress({ offset: 40, widths: { leading: 0, trailing: 160 } })).toBe(0);
  });
});
