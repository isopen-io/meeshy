import type { ListeningBand } from '@/lib/now-playing/listening-band';
import {
  LISTENING_ORBIT_ELLIPSIS,
  LISTENING_ORBIT_TURN_SECONDS,
  estimatedGraphemeWidth,
  fittedOrbitText,
  orbitCircumference,
  orbitFontSize,
  orbitGraphemes,
  orbitPath,
  orbitSide,
  showsListeningOrbit,
} from '@/lib/view/listening-orbit';

/**
 * **L'ÉCOUTE EN ORBITE AUTOUR DE L'AVATAR** (#22495, G2, iso `AvatarListeningOrbit` iOS) — remplace le bandeau qui
 * défilait sur le bas du visage (#16729) : le texte suit un cercle posé au-delà de l'anneau de story et fait un tour
 * en 14 s ; 12 % du tour restent vides ; un texte trop long se termine par « … ». `prefers-reduced-motion` l'arrête,
 * le début en haut. Encre indigo-700 (indigo-100 en sombre).
 *
 * Dessin pur, sans hook : `Avatar` est appelé comme une fonction par des témoins qui rejouent l'arbre sans
 * dispatcher. Décoratif (`aria-hidden`) : l'avatar, ou la ligne qui le porte, dit l'écoute avec des mots, une fois.
 * Sous 40 px, l'orbite ne se pose pas.
 */

const FONT_WEIGHT = 600;

let context: CanvasRenderingContext2D | null | undefined;

/** La largeur d'un graphème dans la police du document, mesurée par le navigateur ; estimée sans lui. */
function graphemeWidth(grapheme: string, fontSize: number): number {
  if (context === undefined) {
    try {
      context = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    } catch {
      context = null;
    }
  }
  if (context === null || typeof getComputedStyle !== 'function') return estimatedGraphemeWidth(grapheme, fontSize);
  context.font = `${FONT_WEIGHT} ${fontSize}px ${getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif'}`;
  const measured = context.measureText(grapheme).width;
  return Number.isFinite(measured) && measured > 0 ? measured : estimatedGraphemeWidth(grapheme, fontSize);
}

/** Le texte qui tient sur le tour, « … » au bout s'il est trop long. */
export function orbitTextOf(band: Pick<ListeningBand, 'glyph' | 'text'>, size: number, outerRadius?: number): string {
  const fontSize = orbitFontSize(size);
  const graphemes = orbitGraphemes(`${band.glyph} ${band.text}`);
  return fittedOrbitText({
    graphemes,
    widths: graphemes.map((grapheme) => graphemeWidth(grapheme, fontSize)),
    circumference: orbitCircumference(size, outerRadius),
    ellipsisWidth: graphemeWidth(LISTENING_ORBIT_ELLIPSIS, fontSize),
  }).join('');
}

export function ListeningOrbit({ band, size, outerRadius }: { readonly band: Pick<ListeningBand, 'glyph' | 'text'>; readonly size: number; readonly outerRadius?: number | undefined }) {
  if (!showsListeningOrbit(size)) return null;
  const side = orbitSide(size, outerRadius);
  const offset = (side - size) / 2;
  const center = side / 2;
  /* Un même diamètre sous un même cadre trace le même cercle : ces deux orbites partagent un chemin identique. */
  const pathId = `listening-orbit-${size}${outerRadius === undefined ? '' : `-${outerRadius}`}`;
  return (
    <svg
      data-listening-orbit=""
      aria-hidden="true"
      focusable="false"
      width={side}
      height={side}
      viewBox={`0 0 ${side} ${side}`}
      className="listening-orbit pointer-events-none absolute"
      style={{ left: -offset, top: -offset, overflow: 'visible' }}
    >
      <defs>
        <path id={pathId} d={orbitPath(size, outerRadius)} />
      </defs>
      <g className="listening-orbit-spin" style={{ transformOrigin: `${center}px ${center}px`, animationDuration: `${LISTENING_ORBIT_TURN_SECONDS}s` }}>
        <text fontSize={orbitFontSize(size)} fontWeight={FONT_WEIGHT} fill="var(--listening-orbit-ink)">
          <textPath href={`#${pathId}`}>{orbitTextOf(band, size, outerRadius)}</textPath>
        </text>
      </g>
    </svg>
  );
}
