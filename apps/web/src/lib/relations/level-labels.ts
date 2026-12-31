import type { RelationLevel } from '@meeshy/shared/types/relation';
import { RELATION_LEVEL_LABELS, RELATION_LEVEL_PRESENTATION, type RelationLabelLanguage } from '@meeshy/shared/utils/relation-levels';

import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **LE NOM ET L'ICÔNE D'UN NIVEAU** (#13938, #14063) — lus dans la table que les
 * trois clients et la passerelle partagent (`RELATION_LEVEL_LABELS`,
 * `RELATION_LEVEL_PRESENTATION`, `@meeshy/shared`), la même que
 * `GET /relations/config` sert. Un niveau ne s'affiche jamais par sa clé, et son
 * nom n'est recopié dans aucun catalogue du web.
 *
 * La table nomme le portugais `pt-BR` ; la langue d'interface du web dit `pt`.
 * Cette correspondance vit ICI, une fois — « Qui est prévenu » et « Mes
 * cercles » la lisent.
 */
const LABEL_LANGUAGE: Readonly<Record<InterfaceLanguage, RelationLabelLanguage>> = {
  fr: 'fr',
  en: 'en',
  es: 'es',
  pt: 'pt-BR',
  de: 'de',
  it: 'it',
  ar: 'ar',
};

export const relationLevelLabel = (language: InterfaceLanguage, level: RelationLevel): string => RELATION_LEVEL_LABELS[LABEL_LANGUAGE[language]][level];

export const relationLevelIcon = (level: RelationLevel): string => RELATION_LEVEL_PRESENTATION[level].icon;

/**
 * **LA COULEUR D'UN NIVEAU** (#17013) — tirée des jetons, iso `CircleLevelColor` (iOS) et
 * `RelationLevel.tint()` (Android). Une seule table : la fiche d'un lien, « Mes cercles » et le
 * marqueur de la carte des positions la lisent, aucune ne la recopie. Le Sang est rouge sang, le Proche a la couleur
 * du feu (#20532, iso `CircleLevelPaint` iOS) ; leur disque sur un avatar vit dans `styles/circle-badge.css`.
 */
const LEVEL_TINT: Readonly<Record<RelationLevel, string>> = {
  BLOOD: 'var(--ios-error-strong)',
  CLOSE: 'var(--ios-state-ephemeral)',
  FRIEND: 'var(--color-success)',
  ACQUAINTANCE: 'var(--ios-info)',
  COMMUNITY: 'var(--color-ink-muted)',
  PUBLIC: 'var(--color-ink-muted)',
};

/** La même couleur, assez foncée ou claire pour tenir 4,5:1 dans les deux schémas. Le bleu de Connaissance n'a pas de
 * variante claire : l'encre du thème le fonce en clair et l'éclaircit en sombre. */
const LEVEL_INK: Readonly<Partial<Record<RelationLevel, string>>> = {
  BLOOD: 'var(--color-error)',
  CLOSE: 'var(--color-warning)',
  ACQUAINTANCE: 'color-mix(in srgb, var(--ios-info) 55%, var(--color-ios-ink))',
};

/** Ce qui se PEINT : un point, un trait, une épingle, un lavis. */
export const relationLevelTint = (level: RelationLevel): string => LEVEL_TINT[level];

/** Ce qui s'ÉCRIT dans la couleur d'un niveau, ou porte un texte : lisible dans les deux schémas. */
export const relationLevelInk = (level: RelationLevel): string => LEVEL_INK[level] ?? LEVEL_TINT[level];
