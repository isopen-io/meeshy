/**
 * LA PROTECTION D'UNE PIÈCE SCELLÉE (#26446).
 *
 * L'auteur la dit dans le pointeur chiffré (`E2EEAttachmentPointer.protection`),
 * y compris pour dire « rien » : un serveur compromis peut réécrire la ligne qu'il
 * sert, jamais ce que libsignal authentifie. Un pointeur sans ce champ vient d'un
 * client antérieur, et sa protection est INCONNUE : la pièce se lit, mais ne se
 * garde ni ne sort.
 *
 * Miroirs : `E2EEAttachmentProtection` (SDK iOS) et `E2eeAttachmentProtection` (Android).
 * Vecteurs : `fixtures/e2ee-content/attachment-protection.vectors.json`.
 */
import { z } from 'zod';

import { MESSAGE_EFFECT_FLAGS } from './message-effect-flags.js';

const MAX_OPENINGS = 0x7fffffff;

export const e2eeAttachmentProtectionSchema = z.object({
  isViewOnce: z.boolean(),
  /** Le nombre d'ouvertures d'une vue unique ; absent, une seule. */
  maxViewOnceCount: z
    .number()
    .int()
    .min(1)
    .max(MAX_OPENINGS)
    .nullish()
    .transform((count) => count ?? undefined),
  isBlurred: z.boolean(),
  /** Les bits de `MESSAGE_EFFECT_FLAGS`, en entier non signé de 32 bits. */
  effectFlags: z.number().int().min(0).max(0xffffffff),
});

export type E2EEAttachmentProtection = Readonly<z.output<typeof e2eeAttachmentProtectionSchema>>;

/** Ce que la ligne servie annonce de la même pièce ; une colonne absente n'annonce rien. */
export type ServedAttachmentProtection = {
  readonly isViewOnce?: boolean | null;
  readonly maxViewOnceCount?: number | null;
  readonly isBlurred?: boolean | null;
  readonly effectFlags?: number | null;
};

export type EffectiveE2EEAttachmentProtection = E2EEAttachmentProtection & {
  /** L'auteur l'a dite dans le chiffré. Faux ⇒ ni garder, ni enregistrer, ni partager. */
  readonly known: boolean;
};

const { VIEW_ONCE, BLURRED } = MESSAGE_EFFECT_FLAGS;

/** Un nombre d'ouvertures servi se borne à [1, 2^31 - 1] : hors bornes vers le bas, une seule, le plus strict. */
const servedOpenings = (count: number | null | undefined): number | undefined => {
  if (typeof count !== 'number') return undefined;
  return count >= 1 ? Math.min(count, MAX_OPENINGS) : 1;
};

const lowest = (counts: readonly (number | undefined)[]): number | undefined => {
  const given = counts.filter((count): count is number => count !== undefined);
  return given.length === 0 ? undefined : Math.min(...given);
};

/**
 * L'union : chaque restriction que dit l'un OU l'autre s'applique. Le serveur peut
 * en ajouter une, jamais en lever une ni relever le nombre d'ouvertures de l'auteur.
 */
export const effectiveE2EEAttachmentProtection = (
  sealed: E2EEAttachmentProtection | undefined,
  served: ServedAttachmentProtection,
): EffectiveE2EEAttachmentProtection => {
  const flags = (sealed?.effectFlags ?? 0) | (served.effectFlags ?? 0);
  const isViewOnce = sealed?.isViewOnce === true || served.isViewOnce === true || (flags & VIEW_ONCE) !== 0;
  const isBlurred = sealed?.isBlurred === true || served.isBlurred === true || (flags & BLURRED) !== 0;
  const sealedOnce = sealed !== undefined && (sealed.isViewOnce || (sealed.effectFlags & VIEW_ONCE) !== 0);
  return {
    known: sealed !== undefined,
    isViewOnce,
    isBlurred,
    effectFlags: (flags | (isViewOnce ? VIEW_ONCE : 0) | (isBlurred ? BLURRED : 0)) >>> 0,
    maxViewOnceCount: isViewOnce ? lowest([sealedOnce ? (sealed.maxViewOnceCount ?? 1) : undefined, servedOpenings(served.maxViewOnceCount)]) : undefined,
  };
};
