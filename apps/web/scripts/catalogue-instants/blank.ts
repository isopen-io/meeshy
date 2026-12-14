/**
 * LE DESSIN SANS SA DONNÉE (#23590) — ce que le client joue sous le texte
 * qu'il réécrit. Il se dérive du SVG d'origine et de l'index des Instants, à
 * l'identique à chaque fois : on ne le garde donc pas dans le dépôt, on le
 * recalcule pour tourner son film et pour le juger.
 *
 * - Chaque tracé dont l'empreinte est celle d'une ligne, d'une aiguille
 *   (#23606) ou d'un segment allumé (#23630) part, avec
 *   ses doublures (le halo blanc dessine le même tracé, plus épais). Un tracé
 *   qui porte un `id` est RÉUTILISÉ ailleurs (`<use href>`) : il reste, vidé,
 *   pour que ses renvois tiennent.
 * - Les pièces graduées (`data-f`) d'un dessin à jauge partent (#23532) : le
 *   client les repeint à la valeur de leur emplacement.
 * - Les classes animées qui portent une donnée sont figées : le texte réécrit
 *   est immobile, son support doit l'être aussi, sinon il en décroche.
 */
import { createHash } from 'node:crypto';

import type { CatalogueInstant, CatalogueInstantHand, CatalogueInstantLine, CatalogueInstantSegment } from '@meeshy/shared/types/sticker-catalogue-instants';
import type { StickerGauge } from '@meeshy/shared/types/sticker-gauge';

export const pathDigest = (d: string): string => createHash('sha256').update(d).digest('hex').slice(0, 8);

type Blankable = Pick<CatalogueInstant, 'freeze'> & {
  readonly lines: readonly Pick<CatalogueInstantLine, 'pd'>[];
  readonly clock?: { readonly hands: readonly Pick<CatalogueInstantHand, 'pd'>[] };
  readonly display?: { readonly digits: readonly (readonly Pick<CatalogueInstantSegment, 'pd'>[])[] };
  readonly gauge?: Pick<StickerGauge, 'slot'>;
};

/** Une pièce graduée, quelle que soit sa forme : un élément vide qui porte `data-f`. */
const GRADUATED = /<(?:path|rect|circle|ellipse|line|polyline|polygon)\b[^>]*\sdata-f="\d+"[^>]*\/>/g;

export function blankSvg(svg: string, instant: Blankable): string {
  const segments = (instant.display?.digits ?? []).flatMap((digit) => digit.flatMap((segment) => (segment.pd === null ? [] : [segment.pd])));
  const gone = new Set([...instant.lines.map((line) => line.pd), ...(instant.clock?.hands.map((hand) => hand.pd) ?? []), ...segments]);
  const ungauged = instant.gauge === undefined ? svg : svg.replace(GRADUATED, '');
  const stripped = ungauged.replace(/<path\b[^>]*?\sd="([^"]*)"[^>]*\/>/g, (whole, d: string) => {
    if (!gone.has(pathDigest(d))) return whole;
    return /\sid="/.test(whole) ? whole.replace(` d="${d}"`, ' d=""') : '';
  });
  if (instant.freeze.length === 0) return stripped;
  const frozen = `<style>${instant.freeze.map((name) => `.${name}`).join(',')}{animation:none!important}</style>`;
  return stripped.replace(/<\/svg>\s*$/, `${frozen}</svg>`);
}
