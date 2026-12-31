import type { CSSProperties, ReactNode } from 'react';

import type { SceneLinkFace, ScenePlaceCard } from '@/lib/canvas/link-face';
import { LINK_FORM_LOOK, LINK_METRICS, LINK_PALETTE, NOTE_FOLD, SCENE_SIDE, sceneSide } from '@/lib/canvas/link-face-style';

import { GlyphSvg, type GlyphShape } from './glyph';
import { SCENE_LINK_GLYPHS } from './glyphs-scene-link';

/**
 * **LES SIX FORMES D'UN LIEN POSÉ, ET LA CARTE D'UN LIEU** (#25082, #26804) —
 * dessinées en HTML à la mesure du sticker, miroir de
 * `StickerTemplates+Link.swift`, `+LinkStyles.swift` et `+LocationCard.swift`.
 * Le composeur, la feuille d'ajout et les lecteurs montent ce même dessin.
 */
const LINE = 1.2;
const { horizontal, vertical, gap } = LINK_METRICS;

type FaceStyle = CSSProperties & { readonly [SCENE_SIDE]?: string };

const face = (side: string, style: CSSProperties): FaceStyle => ({ [SCENE_SIDE]: side, ...style });

const line = (size: number, weight: number, color: string): CSSProperties => ({ fontSize: sceneSide(size), fontWeight: weight, color, lineHeight: LINE });

function Mark({ glyph, side, color }: { readonly glyph: GlyphShape; readonly side: string; readonly color: string }) {
  return <GlyphSvg glyph={glyph} style={{ width: side, height: side, color, flexShrink: 0 }} />;
}

export default function SceneLinkSticker({ face: link, side }: { readonly face: SceneLinkFace; readonly side: string }) {
  const body = bodyOf(link);
  return (
    <span data-scene-link={link.form} className="relative flex items-center text-start whitespace-nowrap" style={face(side, body.style)}>
      {body.children}
    </span>
  );
}

function bodyOf(link: SceneLinkFace): { readonly style: CSSProperties; readonly children: ReactNode } {
  switch (link.form) {
    case 'link.card':
      return cardBody(link);
    case 'link.pill':
      return pillBody(link);
    default:
      return sharedBody(link, link.form);
  }
}

function cardBody({ title, host }: SceneLinkFace) {
  const tile = 1.5;
  return {
    style: {
      gap: sceneSide(gap),
      padding: `${sceneSide(vertical)} ${sceneSide(horizontal)}`,
      borderRadius: sceneSide(0.4),
      backgroundColor: LINK_PALETTE.surface,
      boxShadow: `inset 0 0 0 max(1px, ${sceneSide(0.05)}) ${LINK_PALETTE.hairline}`,
    },
    children: (
      <>
        <span
          className="grid shrink-0 place-items-center"
          style={{ width: sceneSide(tile), height: sceneSide(tile), borderRadius: sceneSide(tile * 0.28), backgroundColor: LINK_PALETTE.accent }}
        >
          <Mark glyph={SCENE_LINK_GLYPHS.linkSimpleBold} side={sceneSide(tile * 0.52)} color={LINK_PALETTE.surface} />
        </span>
        <span className="flex flex-col" style={{ gap: sceneSide(gap * 0.3) }}>
          <span style={line(0.72, 700, LINK_PALETTE.label)}>{title ?? host}</span>
          <span style={line(0.5, 500, LINK_PALETTE.accent)}>{host}</span>
        </span>
      </>
    ),
  };
}

function pillBody({ host }: SceneLinkFace) {
  const height = 0.7 * LINE + vertical * 1.4;
  return {
    style: { gap: sceneSide(gap * 0.6), height: sceneSide(height), padding: `0 ${sceneSide(height / 2)}`, borderRadius: '999px', backgroundColor: LINK_PALETTE.accent },
    children: (
      <>
        <Mark glyph={SCENE_LINK_GLYPHS.linkSimpleBold} side={sceneSide(0.7)} color={LINK_PALETTE.surface} />
        <span style={line(0.7, 600, LINK_PALETTE.surface)}>{host}</span>
      </>
    ),
  };
}

/** Le bouton et le contour lisent où l'on va ; la carte sombre et la note lisent la page. */
function sharedBody({ title: written, host }: SceneLinkFace, form: keyof typeof LINK_FORM_LOOK) {
  const look = LINK_FORM_LOOK[form];
  const title = form === 'link.dark' || form === 'link.note' ? written : undefined;
  const mark = (
    <Mark
      glyph={form === 'link.button' ? SCENE_LINK_GLYPHS.arrowUpRightBold : SCENE_LINK_GLYPHS.linkSimpleBold}
      side={sceneSide(title === undefined ? 0.66 : 0.9)}
      color={look.hostInk}
    />
  );
  return {
    style: {
      gap: sceneSide(gap),
      padding: `${sceneSide(vertical * 1.1)} ${sceneSide(horizontal * 1.1)}`,
      borderRadius: look.radius,
      background: look.background,
      ...('border' in look ? { boxShadow: `inset 0 0 0 ${look.border}` } : {}),
      ...(form === 'link.note' ? { clipPath: `polygon(0 0, 100% 0, 100% calc(100% - ${NOTE_FOLD.side}), calc(100% - ${NOTE_FOLD.side}) 100%, 0 100%)` } : {}),
    },
    children: (
      <>
        {form === 'link.button' ? null : mark}
        <span className="flex flex-col" style={{ gap: sceneSide(gap * 0.2) }}>
          {title === undefined ? null : <span style={line(0.7, 700, look.ink)}>{title}</span>}
          <span style={line(title === undefined ? 0.7 : 0.48, title === undefined ? 700 : 500, look.hostInk)}>{host}</span>
        </span>
        {form === 'link.button' ? mark : null}
        {form === 'link.note' ? (
          <span aria-hidden className="absolute bottom-0 right-0 block" style={{ width: NOTE_FOLD.side, height: NOTE_FOLD.side, background: `linear-gradient(to bottom right, ${NOTE_FOLD.ink} 50%, transparent 50%)` }} />
        ) : null}
      </>
    ),
  };
}

/** Un plan STYLISÉ, jamais une carte réelle : aucune tuile ne part demander où se trouve le lecteur. */
export function ScenePlaceCardSticker({ card, side }: { readonly card: ScenePlaceCard; readonly side: string }) {
  return (
    <span
      data-scene-place-card
      className="flex flex-col overflow-hidden whitespace-nowrap text-center"
      style={face(side, { minWidth: sceneSide(5.2 + horizontal * 2), borderRadius: sceneSide(0.45), backgroundColor: LINK_PALETTE.surface, boxShadow: `inset 0 0 0 max(1px, ${sceneSide(0.05)}) ${LINK_PALETTE.hairline}` })}
    >
      <span aria-hidden className="relative block overflow-hidden" style={{ height: sceneSide(2.6), backgroundColor: LINK_PALETTE.ground }}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full" fill="none">
          <rect x="62" y="12" width="26" height="34" fill={LINK_PALETTE.park} />
          {['M0 62L100 55', 'M34 0L42 100', 'M5 10L30 100'].map((street) => (
            <g key={street}>
              <path d={street} stroke={LINK_PALETTE.surface} strokeWidth={5} vectorEffect="none" />
              <path d={street} stroke={LINK_PALETTE.hairline} strokeOpacity={0.55} strokeWidth={1} />
            </g>
          ))}
        </svg>
        <span className="absolute inset-0 grid place-items-center">
          <Mark glyph={SCENE_LINK_GLYPHS.mapPinFill} side={sceneSide(0.92)} color={LINK_PALETTE.pin} />
        </span>
      </span>
      <span className="flex flex-col" style={{ gap: sceneSide(gap * 0.3), padding: `${sceneSide(vertical * 0.8)} ${sceneSide(horizontal)} ${sceneSide(vertical)}` }}>
        <span style={line(0.8, 700, LINK_PALETTE.label)}>{card.name}</span>
        {card.detail === undefined ? null : <span style={line(0.52, 500, LINK_PALETTE.detail)}>{card.detail}</span>}
      </span>
    </span>
  );
}
