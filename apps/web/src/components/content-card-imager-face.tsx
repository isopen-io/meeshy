import type { CSSProperties, ReactNode } from 'react';

import { PUBLICATION_VISUAL_PALETTE_COLORS, type PublicationVisualPaletteColors } from '@meeshy/shared/utils/publication-visual-palettes';
import { PUBLICATION_VISUAL_TILT_DEGREES, type PublicationVisualSeed } from '@meeshy/shared/utils/publication-visual-seed';

import { CARD_TYPEFACES } from '@/lib/export/message-card-templates';

import '@/styles/story-fonts.css';

/**
 * **LE VISUEL D'UNE PUBLICATION SANS MÉDIA** (#21165, graine #21166) — un
 * post texte, une humeur, le fond d'un son : le visuel « Imager » que la
 * graine de l'identifiant tire, toujours le même pour la même publication,
 * sur les trois plateformes et dans son image d'aperçu. Planche :
 * `docs/product/planche-carte-publication-en-conversation.html` § 2 et § 5.
 *
 * Les couleurs viennent des palettes PARTAGÉES (`publication-visual-palettes`,
 * gardées contre `CARD_PALETTES` et iOS), la police de `CARD_TYPEFACES`
 * (Imager) : rien n'est recopié ici. Le texte est celui que le Prisme sert au
 * lecteur ; un extrait de 140 signes au plus, coupé à un mot.
 */

export const IMAGER_EXCERPT_LIMIT = 140;

const ELLIPSIS = '…';

/** Le corps posé sur le visuel : 26 px jusqu'à 40 signes, 20 jusqu'à 90, 16 au-delà. */
export function imagerBodyOf(text: string): { readonly body: string; readonly size: number } {
  const trimmed = text.trim();
  const body = trimmed.length <= IMAGER_EXCERPT_LIMIT ? trimmed : excerptOf(trimmed);
  return { body, size: body.length <= 40 ? 26 : body.length <= 90 ? 20 : 16 };
}

function excerptOf(text: string): string {
  const cut = text.slice(0, IMAGER_EXCERPT_LIMIT);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd()}${ELLIPSIS}`;
}

const MOOD_TEXT_SIZE = 18;

const gradientOf = (palette: PublicationVisualPaletteColors): string =>
  `linear-gradient(160deg, ${palette.background.map(([offset, color]) => `${color} ${Math.round(offset * 100)}%`).join(', ')})`;

const panelOf = (palette: PublicationVisualPaletteColors): string =>
  `color-mix(in srgb, var(--color-on-media) ${palette.scheme === 'dark' ? 8 : 62}%, transparent)`;

export function ContentCardImagerFace({
  seed,
  text,
  textLanguage,
  emoji,
  height,
  children,
}: {
  readonly seed: PublicationVisualSeed;
  readonly text?: string;
  readonly textLanguage?: string;
  readonly emoji?: string;
  readonly height: number;
  readonly children?: ReactNode;
}) {
  const palette = PUBLICATION_VISUAL_PALETTE_COLORS[seed.paletteIndex]!;
  const typeface = CARD_TYPEFACES[seed.typeface];
  const { body, size } = imagerBodyOf(text ?? '');
  const font = typeface.replyFont;
  const bodyStyle: CSSProperties = {
    fontFamily: font.family === null ? 'var(--font-native)' : `"${font.family}", var(--font-native)`,
    fontWeight: font.weight,
    fontStyle: font.style,
    fontSize: Math.round((emoji === undefined ? size : MOOD_TEXT_SIZE) * typeface.replyScale),
    color: palette.ink,
  };
  const inner = (
    <>
      {seed.motif === 'filet' ? <span data-imager-motif="filet" className="content-card-imager-rule block" style={{ backgroundColor: palette.accent }} /> : null}
      {seed.motif === 'guillemets' ? (
        <span data-imager-motif="guillemets" className="content-card-imager-quote" style={{ color: palette.accent }}>
          “
        </span>
      ) : null}
      {emoji === undefined ? null : <span className="content-card-imager-emoji">{emoji}</span>}
      {body === '' ? null : (
        <span data-content-card-text className="content-card-imager-body" style={bodyStyle} {...(textLanguage === undefined || textLanguage === '' ? {} : { lang: textLanguage })}>
          {body}
        </span>
      )}
    </>
  );
  return (
    <span
      data-content-card-imager={palette.id}
      data-typeface={seed.typeface}
      data-tilt={seed.tilt}
      data-align={seed.alignment}
      data-motif={seed.motif}
      className="content-card-imager"
      style={{ height, backgroundImage: gradientOf(palette) }}
    >
      {palette.glow === null ? null : (
        <span className="content-card-imager-glow" style={{ backgroundImage: `radial-gradient(circle at 75% 25%, ${palette.glow}, transparent 55%)` }} />
      )}
      <span aria-hidden="true" className="content-card-imager-stage" style={{ rotate: `${PUBLICATION_VISUAL_TILT_DEGREES[seed.tilt]}deg` }}>
        {seed.motif === 'cadre' ? (
          <span data-imager-motif="cadre" className="content-card-imager-frame" style={{ borderColor: `color-mix(in srgb, ${palette.accent} 55%, transparent)` }} />
        ) : null}
        <span
          className="content-card-imager-block block"
          {...(seed.motif === 'panneau' ? { 'data-panel': '', 'data-imager-motif': 'panneau', style: { backgroundColor: panelOf(palette) } } : {})}
        >
          {inner}
        </span>
      </span>
      {children}
    </span>
  );
}
