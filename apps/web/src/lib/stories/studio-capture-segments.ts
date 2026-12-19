import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **LA PRISE EN SEGMENTS** (#10312, jumelle web de `ComposerCaptureSegments`
 * et `ComposerCaptureTopRow.segmentCount` d'iOS, #10310) — chaque film arrêté
 * est un FICHIER déjà écrit qui s'accumule ; « Poser » les assemble, retirer
 * le dernier le jette. Rien ne se rejoue : un segment est un `File`.
 */

/** L'indicateur compte celui qui s'écrit : le premier enregistrement est le segment 1. */
export function segmentCount({ pending, recording }: { readonly pending: number; readonly recording: boolean }): number {
  return Math.max(0, pending) + (recording ? 1 : 0);
}

/** L'écran montre le chiffre seul (iOS `segmentBadge`, #17469) : la puce tient sur un téléphone étroit. */
export function segmentBadge(count: number, language: InterfaceLanguage): string {
  return new Intl.NumberFormat(language).format(Math.max(0, Math.trunc(count)));
}

type PluralForms = Readonly<Partial<Record<Intl.LDMLPluralRule, (count: string) => string>>> & {
  readonly other: (count: string) => string;
};

const SEGMENTS: Readonly<Record<InterfaceLanguage, PluralForms>> = {
  fr: { one: (n) => `${n} segment`, other: (n) => `${n} segments` },
  en: { one: (n) => `${n} segment`, other: (n) => `${n} segments` },
  es: { one: (n) => `${n} segmento`, other: (n) => `${n} segmentos` },
  pt: { one: (n) => `${n} segmento`, other: (n) => `${n} segmentos` },
  de: { one: (n) => `${n} Segment`, other: (n) => `${n} Segmente` },
  it: { one: (n) => `${n} segmento`, other: (n) => `${n} segmenti` },
  ar: {
    zero: (n) => `${n} مقطع`,
    one: () => 'مقطع واحد',
    two: () => 'مقطعان',
    few: (n) => `${n} مقاطع`,
    many: (n) => `${n} مقطعًا`,
    other: (n) => `${n} مقطع`,
  },
};

/** Le lecteur d'écran entend le MOT, accordé par `Intl.PluralRules` : « 1 segment », jamais « 1 segments ». */
export function segmentCountLabel(count: number, language: InterfaceLanguage): string {
  const whole = Math.max(0, Math.trunc(count));
  const forms = SEGMENTS[language];
  const form = forms[new Intl.PluralRules(language).select(whole)] ?? forms.other;
  return form(segmentBadge(whole, language));
}

/** « Poser » n'existe que s'il y a quelque chose à poser. */
export function canValidateTakes(takes: readonly File[]): boolean {
  return takes.length > 0;
}

export function dropLastTake(takes: readonly File[]): readonly File[] {
  return takes.slice(0, -1);
}

/**
 * Ce que « Poser » rend : un segment unique EST le fichier ; à partir de deux,
 * ils s'assemblent — et un assemblage manqué retombe sur le dernier plutôt
 * que de perdre la prise (iOS `validateSegments`).
 */
export type TakeToPlace =
  | { readonly kind: 'single'; readonly file: File }
  | { readonly kind: 'assemble'; readonly files: readonly File[]; readonly fallback: File };

export function takeToPlace(takes: readonly File[]): TakeToPlace | null {
  const last = takes[takes.length - 1];
  if (last === undefined) return null;
  return takes.length === 1 ? { kind: 'single', file: last } : { kind: 'assemble', files: takes, fallback: last };
}
