import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';

import type { EntranceEffect, PersistentEffect } from './effects-playback';

/**
 * LES DIX EFFETS DÉCORATIFS — SITE UNIQUE (#6175, revue-correction défaut
 * majeur 1) : nom, bit et famille (entrée / permanent), DANS L'ORDRE d'iOS
 * (`EffectsPickerView.swift:65-96`).
 *
 * Avant ce fichier, la MÊME décomposition vivait à DEUX endroits qui avaient
 * déjà commencé à diverger. Une troisième déclaration aurait fait diverger
 * trois listes en trois cycles, exactement le motif que le CLAUDE.md racine
 * documente pour le Prisme. La baguette de la barre sur une ligne (#24424,
 * `send/composer-wand.ts`) DÉRIVE ses pages Apparition et En continu de CETTE
 * liste : un effet ajouté ici paraît dans son menu, à sa page. Le nom est
 * celui de la lecture (`effects-playback.ts`) ; le libellé vit au catalogue
 * (`composer.wand.effect.<nom>`), jamais ici.
 */
export type DecorativeEffectKind = 'entrance' | 'persistent';

export type DecorativeEffectId = EntranceEffect | PersistentEffect;

export type DecorativeEffect = {
  readonly id: DecorativeEffectId;
  readonly flag: number;
  readonly kind: DecorativeEffectKind;
};

export const DECORATIVE_EFFECTS: readonly DecorativeEffect[] = [
  { id: 'shake', flag: MESSAGE_EFFECT_FLAGS.SHAKE, kind: 'entrance' },
  { id: 'zoom', flag: MESSAGE_EFFECT_FLAGS.ZOOM, kind: 'entrance' },
  { id: 'explode', flag: MESSAGE_EFFECT_FLAGS.EXPLODE, kind: 'entrance' },
  { id: 'confetti', flag: MESSAGE_EFFECT_FLAGS.CONFETTI, kind: 'entrance' },
  { id: 'fireworks', flag: MESSAGE_EFFECT_FLAGS.FIREWORKS, kind: 'entrance' },
  { id: 'waoo', flag: MESSAGE_EFFECT_FLAGS.WAOO, kind: 'entrance' },
  { id: 'glow', flag: MESSAGE_EFFECT_FLAGS.GLOW, kind: 'persistent' },
  { id: 'pulse', flag: MESSAGE_EFFECT_FLAGS.PULSE, kind: 'persistent' },
  { id: 'rainbow', flag: MESSAGE_EFFECT_FLAGS.RAINBOW, kind: 'persistent' },
  { id: 'sparkle', flag: MESSAGE_EFFECT_FLAGS.SPARKLE, kind: 'persistent' },
];
