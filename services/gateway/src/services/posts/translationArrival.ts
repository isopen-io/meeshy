import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { messageProtection } from '@meeshy/shared/utils/message-protection';
import { createHash } from 'node:crypto';

/**
 * UNE TRADUCTION ARRIVE APRÈS SON TEXTE (#26312) — entre l'envoi au traducteur
 * et le résultat, la publication a pu être modifiée ou supprimée. Le résultat ne
 * s'écrit, donc ne se diffuse, que si la ligne existe encore et porte toujours
 * le texte traduit. La condition vit dans le filtre de l'écriture : atomique.
 */
const VEILS =
  MESSAGE_EFFECT_FLAGS.EPHEMERAL | MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ | MESSAGE_EFFECT_FLAGS.BLURRED | MESSAGE_EFFECT_FLAGS.VIEW_ONCE;

type ArrivalFilter = Record<string, null | string | { readonly $not: { readonly $bitsAnySet: number } }>;

/** `sourceText` manque quand la passerelle a redémarré pendant la tâche : seule la suppression se vérifie alors. */
export const stillTheTranslatedText = (field: 'content' | 'caption' | 'alt', sourceText: string | undefined): ArrivalFilter =>
  sourceText === undefined ? {} : { [field]: sourceText };

export const NOT_DELETED: ArrivalFilter = { deletedAt: null };

export const NOT_VEILED: ArrivalFilter = { effectFlags: { $not: { $bitsAnySet: VEILS } } };

/** Ce que le traducteur rend tel quel avec un texte de story : l'empreinte du texte envoyé, jamais le texte. */
export const storyTextVersion = (text: string): string => createHash('sha256').update(text.trim()).digest('hex').slice(0, 16);

/** Un commentaire flouté, éphémère ou à vue unique ne laisse aucune traduction derrière lui (#26312). */
export const isVeiled = (effectFlags: number | null | undefined): boolean => {
  const { viewOnce, blurred, ephemeral } = messageProtection({ effectFlags });
  return viewOnce || blurred || ephemeral;
};
