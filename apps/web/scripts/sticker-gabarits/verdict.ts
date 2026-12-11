/**
 * LE VERDICT D'UN FILM DE GABARIT (#23144, lot C3) et l'index qui en sort.
 *
 * Un gabarit est un dessin IMMOBILE : un seul instant se juge, au seuil strict
 * du catalogue (`solid`, les pixels dont les quatre voisins s'écartent aussi —
 * une pièce perdue ou mal peinte). Le film tient sous 96 Ko et dans le format
 * ouvert ; sinon il n'est pas écrit, et sa cause est rangée dans l'index.
 */
import { createHash } from 'node:crypto';

import type { StickerTextZone } from '@meeshy/shared/types/sticker-pack';

export const GABARIT_MAX_BYTES = 96 * 1024;
export const GABARIT_SOLID = 0.004;
export const GABARIT_WORST = 0.09;

export type GabaritVariantVerdict = {
  readonly lang: string;
  readonly name: string;
  readonly film: Uint8Array | null;
  readonly ratio: number;
  readonly solid: number;
  readonly lossy: readonly string[];
  readonly cause: string | null;
};

const pct = (ratio: number): string => `${(ratio * 100).toFixed(2)} %`;

export function gabaritVerdict(o: {
  readonly lang: string;
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly ratio: number;
  readonly solid: number;
  readonly lossy: readonly string[];
  readonly refusal: string | null;
}): GabaritVariantVerdict {
  const base = { lang: o.lang, name: o.name, ratio: o.ratio, solid: o.solid, lossy: o.lossy };
  const losses = o.lossy.length > 0 ? ` (${o.lossy.join(', ')})` : '';
  const cause =
    o.solid > GABARIT_SOLID || o.ratio > GABARIT_WORST
      ? `parité ${pct(o.solid)} plein, ${pct(o.ratio)} au total${losses}`
      : o.bytes.length > GABARIT_MAX_BYTES
        ? `${(o.bytes.length / 1024).toFixed(1)} Ko, au-delà de ${GABARIT_MAX_BYTES / 1024} Ko`
        : o.refusal;
  return cause === null ? { ...base, film: o.bytes, cause: null } : { ...base, film: null, cause };
}

export type GabaritIndexEntry = {
  readonly id: string;
  readonly key: string;
  readonly family: string;
  readonly emoji: string;
  readonly zones: readonly StickerTextZone[];
  readonly problems: readonly string[];
  readonly variants: readonly GabaritVariantVerdict[];
};

/** Un gabarit à problème ne publie AUCUN film : ses variantes restent dans l'index, refusées, avec la cause. */
export function withheld(entry: GabaritIndexEntry): GabaritIndexEntry {
  if (entry.problems.length === 0) return entry;
  return { ...entry, variants: entry.variants.map((v) => (v.film === null ? v : { ...v, film: null, cause: 'gabarit à problème : aucun film publié' })) };
}

/** L'index écrit, trié par identifiant puis par langue : deux tournages des mêmes PDF donnent le même texte. */
export function serializeGabaritIndex(entries: readonly GabaritIndexEntry[]): string {
  const rows = [...entries]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((entry) => ({
      id: entry.id,
      key: entry.key,
      family: entry.family,
      emoji: entry.emoji,
      ...(entry.zones.length === 0 ? {} : { zones: entry.zones }),
      ...(entry.problems.length === 0 ? {} : { problems: entry.problems }),
      variants: [...entry.variants]
        .sort((a, b) => (a.lang < b.lang ? -1 : a.lang > b.lang ? 1 : 0))
        .map((v) =>
          v.film === null
            ? { lang: v.lang, film: null, cause: v.cause }
            : { lang: v.lang, film: `${v.name}.lottie`, format: 'lottie', bytes: v.film.length, sha256: createHash('sha256').update(v.film).digest('hex') },
        ),
    }));
  return `${JSON.stringify({ schema: 1, gabarits: rows }, null, 2)}\n`;
}
