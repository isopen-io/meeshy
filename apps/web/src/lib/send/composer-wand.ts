import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';

import type { ComposerWandGlyphName as GlyphName } from '@/components/glyphs-composer-wand';
import { DECORATIVE_EFFECTS, type DecorativeEffect, type DecorativeEffectId } from '@/lib/effects';

import type { ComposeProtection } from './compose-protection';
import type { ImposedLocks } from './reply-contagion';

/**
 * LA BAGUETTE : UN MENU D'EFFETS À SOUS-MENUS (#24424, § E de `docs/product/barre-de-saisie-une-ligne/README.md`) —
 * jumelle de `ComposerWandMenu.swift`.
 *
 * Racine : Protection (Éphémère, Flou, Vue unique) se coche sur place ; Apparition › et En continu › ouvrent un
 * sous-menu ; Récemment ici › ouvre les trois dernières combinaisons de la conversation ; Tout effacer quand un effet
 * est coché. Chaque ligne porte son icône (E2).
 */

/** Ce que la baguette arme : les bits du message (flou, vue unique, effets décoratifs) et la durée de l'éphémère —
 * `null` sans éphémère, `0` pour la flamme-œil (`EPHEMERAL_AFTER_READ_SECONDS`). */
export type WandCombo = { readonly flags: number; readonly ephemeralSeconds: number | null };

export const EMPTY_WAND_COMBO: WandCombo = { flags: 0, ephemeralSeconds: null };

/** Cocher Éphémère arme cette durée ; sa barre d'options la change (E3). */
export const WAND_DEFAULT_EPHEMERAL_SECONDS = 15;

export type WandEffectId = 'ephemeral' | 'blurred' | 'viewOnce' | DecorativeEffectId;

/** Un effet du menu : `flag` nul pour l'éphémère, qui se porte par sa durée. */
export type WandEffect = { readonly id: WandEffectId; readonly flag: number | null; readonly glyph: GlyphName };

export const WAND_PROTECTIONS: readonly WandEffect[] = [
  { id: 'ephemeral', flag: null, glyph: 'timer' },
  { id: 'blurred', flag: MESSAGE_EFFECT_FLAGS.BLURRED, glyph: 'eyeSlash' },
  { id: 'viewOnce', flag: MESSAGE_EFFECT_FLAGS.VIEW_ONCE, glyph: 'numberCircleOne' },
];

/** L'icône de chaque effet décoratif (E2) : un `Record` sur le nom, donc un effet ajouté au site unique sans icône ne
 * compile pas. Les effets eux-mêmes — nom, bit, famille — viennent de `lib/effects.ts`, jamais d'une liste d'ici. */
const DECORATIVE_GLYPHS: Readonly<Record<DecorativeEffectId, GlyphName>> = {
  shake: 'vibrate',
  zoom: 'arrowsOutSimple',
  explode: 'lightning',
  confetti: 'confetti',
  fireworks: 'shootingStar',
  waoo: 'star',
  glow: 'sun',
  pulse: 'heartbeat',
  rainbow: 'rainbow',
  sparkle: 'sparkle',
};

const wandEffectOf = (effect: DecorativeEffect): WandEffect => ({ id: effect.id, flag: effect.flag, glyph: DECORATIVE_GLYPHS[effect.id] });

/** Apparition : les effets d'entrée du site unique, dans son ordre. */
export const WAND_APPEARANCES: readonly WandEffect[] = DECORATIVE_EFFECTS.filter((effect) => effect.kind === 'entrance').map(wandEffectOf);

/** En continu : les effets permanents du site unique, dans son ordre. */
export const WAND_CONTINUOUS: readonly WandEffect[] = DECORATIVE_EFFECTS.filter((effect) => effect.kind === 'persistent').map(wandEffectOf);

const ORDERED: readonly WandEffect[] = [...WAND_PROTECTIONS, ...WAND_APPEARANCES, ...WAND_CONTINUOUS];

/** Les bits qu'une combinaison peut porter : flou, vue unique et les dix effets — jamais l'éphémère, porté par sa
 * durée, ni un bit que la baguette ne montre pas. */
const ARMABLE = ORDERED.reduce((mask, effect) => mask | (effect.flag ?? 0), 0);
const VEIL = MESSAGE_EFFECT_FLAGS.BLURRED | MESSAGE_EFFECT_FLAGS.VIEW_ONCE;

export const wandGlyph: GlyphName = 'magicWand';

export function comboContains(combo: WandCombo, effect: WandEffect): boolean {
  return effect.flag === null ? combo.ephemeralSeconds !== null : (combo.flags & effect.flag) !== 0;
}

export const comboIsEmpty = (combo: WandCombo): boolean => combo.flags === 0 && combo.ephemeralSeconds === null;

/** Le compte que la baguette affiche (E5) : l'éphémère compte pour un. */
export const comboCount = (combo: WandCombo): number => ORDERED.filter((effect) => comboContains(combo, effect)).length;

/** L'icône d'une combinaison : celle de son premier effet, dans l'ordre du menu (E2). */
export const comboGlyph = (combo: WandCombo): GlyphName => ORDERED.find((effect) => comboContains(combo, effect))?.glyph ?? wandGlyph;

export const sameCombo = (a: WandCombo, b: WandCombo): boolean => a.flags === b.flags && a.ephemeralSeconds === b.ephemeralSeconds;

/** La protection du composeur, lue comme une combinaison. */
export function comboOf(protection: ComposeProtection): WandCombo {
  const veil = (protection.blurred === true ? MESSAGE_EFFECT_FLAGS.BLURRED : 0) | (protection.viewOnce === true ? MESSAGE_EFFECT_FLAGS.VIEW_ONCE : 0);
  return { flags: (veil | (protection.effectFlags ?? 0)) & ARMABLE, ephemeralSeconds: protection.ephemeralSeconds ?? null };
}

/** La combinaison, rendue au composeur dans la forme qu'il envoie (`ComposeProtection`). */
export function protectionOfCombo(combo: WandCombo): ComposeProtection {
  const effectFlags = combo.flags & ARMABLE & ~VEIL;
  return {
    ...(combo.ephemeralSeconds === null ? {} : { ephemeralSeconds: combo.ephemeralSeconds }),
    ...((combo.flags & MESSAGE_EFFECT_FLAGS.BLURRED) === 0 ? {} : { blurred: true }),
    ...((combo.flags & MESSAGE_EFFECT_FLAGS.VIEW_ONCE) === 0 ? {} : { viewOnce: true }),
    ...(effectFlags === 0 ? {} : { effectFlags }),
  };
}

/** Cocher un effet. Flou et vue unique s'excluent (`toggledVeil`) ; cocher l'éphémère lui donne la durée par défaut. */
export function toggledCombo(effect: WandEffect, combo: WandCombo): WandCombo {
  if (effect.flag === null) return { ...combo, ephemeralSeconds: combo.ephemeralSeconds === null ? WAND_DEFAULT_EPHEMERAL_SECONDS : null };
  if ((combo.flags & effect.flag) !== 0) return { ...combo, flags: combo.flags & ~effect.flag };
  const exclusive = effect.flag === MESSAGE_EFFECT_FLAGS.BLURRED ? MESSAGE_EFFECT_FLAGS.VIEW_ONCE : effect.flag === MESSAGE_EFFECT_FLAGS.VIEW_ONCE ? MESSAGE_EFFECT_FLAGS.BLURRED : 0;
  return { ...combo, flags: (combo.flags | effect.flag) & ~exclusive };
}

/** La barre d'options règle la durée de l'éphémère, rien d'autre (E3). */
export const withEphemeralSeconds = (combo: WandCombo, seconds: number | null): WandCombo => ({ ...combo, ephemeralSeconds: seconds });

/** Seul un effet à options a une barre d'options : l'éphémère, sa durée, tant que le menu est ouvert (E3). */
export const showsOptionsBar = ({ menuOpen, current }: { readonly menuOpen: boolean; readonly current: WandCombo }): boolean =>
  menuOpen && current.ephemeralSeconds !== null;

export type WandOffer = {
  readonly ephemeral: boolean;
  readonly blur: boolean;
  readonly viewOnce: boolean;
  readonly appearance: boolean;
  readonly continuous: boolean;
};

export const WAND_OFFER_EVERYTHING: WandOffer = { ephemeral: true, blur: true, viewOnce: true, appearance: true, continuous: true };

function offers(offer: WandOffer, effect: WandEffect): boolean {
  if (effect.id === 'ephemeral') return offer.ephemeral;
  if (effect.id === 'blurred') return offer.blur;
  if (effect.id === 'viewOnce') return offer.viewOnce;
  return WAND_APPEARANCES.includes(effect) ? offer.appearance : offer.continuous;
}

export const wandOffersAnything = (offer: WandOffer): boolean =>
  offer.ephemeral || offer.blur || offer.viewOnce || offer.appearance || offer.continuous;

export type WandPage = 'root' | 'appearance' | 'continuous' | 'recent';

export type WandRow =
  | { readonly kind: 'header' }
  | { readonly kind: 'toggle'; readonly effect: WandEffect; readonly checked: boolean; readonly locked: boolean }
  | { readonly kind: 'submenu'; readonly page: Exclude<WandPage, 'root'>; readonly armed: number }
  | { readonly kind: 'recent'; readonly combo: WandCombo }
  | { readonly kind: 'back' }
  | { readonly kind: 'clearAll' };

type RowsInput = {
  readonly page: WandPage;
  readonly current: WandCombo;
  readonly recents: readonly WandCombo[];
  readonly offer: WandOffer;
  /** Ce que la citation impose (#8557) : coché, et verrouillé. */
  readonly locks: ImposedLocks;
};

const lockedBy = (locks: ImposedLocks, effect: WandEffect): boolean =>
  (effect.id === 'ephemeral' && locks.ephemeral) || (effect.id === 'blurred' && locks.blurred);

function toggles(effects: readonly WandEffect[], { current, offer, locks }: RowsInput): readonly WandRow[] {
  return effects
    .filter((effect) => offers(offer, effect))
    .map((effect) => ({ kind: 'toggle', effect, checked: comboContains(current, effect), locked: lockedBy(locks, effect) }) as const);
}

export const WAND_RECENT_LIMIT = 3;

function rootRows(input: RowsInput): readonly WandRow[] {
  const protections = toggles(WAND_PROTECTIONS, input);
  const pages = [
    ['appearance', WAND_APPEARANCES],
    ['continuous', WAND_CONTINUOUS],
  ] as const;
  const submenus: readonly WandRow[] = pages.flatMap(([page, effects]) => {
    const offered = effects.filter((effect) => offers(input.offer, effect));
    return offered.length === 0 ? [] : [{ kind: 'submenu', page, armed: offered.filter((effect) => comboContains(input.current, effect)).length } as const];
  });
  const recent: readonly WandRow[] = input.recents.some((combo) => !comboIsEmpty(combo)) ? [{ kind: 'submenu', page: 'recent', armed: 0 }] : [];
  const clear: readonly WandRow[] = comboIsEmpty(input.current) ? [] : [{ kind: 'clearAll' }];
  return [...(protections.length === 0 ? [] : [{ kind: 'header' } as const, ...protections]), ...submenus, ...recent, ...clear];
}

export function wandRows(input: RowsInput): readonly WandRow[] {
  switch (input.page) {
    case 'root':
      return rootRows(input);
    case 'appearance':
      return [{ kind: 'back' }, ...toggles(WAND_APPEARANCES, input)];
    case 'continuous':
      return [{ kind: 'back' }, ...toggles(WAND_CONTINUOUS, input)];
    case 'recent':
      return [
        { kind: 'back' },
        ...input.recents
          .filter((combo) => !comboIsEmpty(combo))
          .slice(0, WAND_RECENT_LIMIT)
          .map((combo) => ({ kind: 'recent', combo }) as const),
      ];
  }
}

/** La combinaison envoyée passe en tête ; une même combinaison n'apparaît qu'une fois ; trois au plus (E1, E6). */
export function recordedRecents(combo: WandCombo, recents: readonly WandCombo[]): readonly WandCombo[] {
  if (comboIsEmpty(combo)) return recents;
  return [combo, ...recents.filter((other) => !sameCombo(other, combo))].slice(0, WAND_RECENT_LIMIT);
}
