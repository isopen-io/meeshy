/**
 * L'ACCENT POSÉ SUR UN MÉDIA (#21166, #21165).
 *
 * Sur la face d'une carte de publication, l'auteur et les compteurs sont
 * blancs ; un like, un favori ou une vue déjà faits s'y marquent par un LISERÉ
 * à l'accent de la conversation autour du glyphe blanc. Ce liseré doit tenir
 * 3:1 contre le blanc (WCAG 1.4.11) : un accent qui tient garde sa teinte,
 * sinon il est mêlé au noir (`color-mix(in srgb, …)`) du plus PETIT pas de
 * `ACCENT_ON_MEDIA_STEP` qui atteint 3:1.
 *
 * Rend toujours `#RRGGBB` en majuscules. Une entrée qui n'est pas `#RRGGBB`
 * (dièse facultatif) rend le noir, qui tient toujours : le rendu ne casse pas.
 * Les miroirs Swift (MeeshySDK) et Kotlin rejouent
 * `fixtures/accent-on-media.vectors.json`.
 */
import { contrastRatio, mixHex } from './author-ink.js';

export const ACCENT_ON_MEDIA_MIN_CONTRAST = 3;
export const ACCENT_ON_MEDIA_STEP = 0.02;

const BLACK = '#000000';
const WHITE = '#FFFFFF';
const HEX = /^#?([0-9a-f]{6})$/i;

export const accentOnMedia = (hex: string): string => {
  const match = HEX.exec(hex.trim());
  if (match === null) return BLACK;
  const accent = `#${match[1]!.toUpperCase()}`;
  const steps = Array.from({ length: Math.ceil(1 / ACCENT_ON_MEDIA_STEP) + 1 }, (_, i) => Math.min(1, i * ACCENT_ON_MEDIA_STEP));
  const legible = steps
    .map((t) => (t === 0 ? accent : mixHex(accent, BLACK, t).toUpperCase()))
    .find((candidate) => contrastRatio(candidate, WHITE) >= ACCENT_ON_MEDIA_MIN_CONTRAST);
  return legible ?? BLACK;
};
