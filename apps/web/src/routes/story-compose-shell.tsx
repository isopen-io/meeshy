import type { ReactNode } from 'react';

import { Glyph } from '@/components/glyph';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { currentHistory, reelsExitOf } from '@/lib/reels/exit';
import type { PublicationKind, StudioOrigin } from '@/lib/stories/publication-kind';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import { chromeFade, STUDIO_ROUND_HOST, STUDIO_ROUND_HOST_STYLE, StudioRoundFace } from '@/routes/story-compose-chrome';
import { Link } from '@/routes/route-table';

const TITLE_KEY = { STORY: 'story.studio.title', POST: 'story.studio.title.post', REEL: 'story.studio.title.reel' } as const;

/** La barre haute d'iOS (`ComposerTopBar.swift:49-71`) : ✕ · rail · ⋯. Le
 * rail des scènes (#7684) prend la place du titre dès la deuxième page — le
 * titre reste pour le lecteur d'écran, et la scène ne change pas de hauteur
 * quand le rail apparaît.
 *
 * PLEIN ÉCRAN (maquette 2026-09-27, #8370, retour porteur #8413) : l'écran est
 * une COLONNE — la barre haute, la zone de la scène, le socle. Ni ✕ ni ⋯ ni le
 * socle ne se posent sur le dessin : la scène se cadre dans ce qui reste
 * entre eux (`ComposerSceneSurface`, `.padding(.top, ComposerTopBar.height)`).
 * Le SOL (`floor`) est peint sous les trois, sur l'écran entier ; les
 * contrôles flottent dessus en verre, aucune bande opaque ne le coupe. */
export function StudioShell({
  kind,
  origin,
  rail,
  menu,
  floor,
  onCancel,
  cancelLabel,
  chromeHidden = false,
  children,
}: {
  readonly kind: PublicationKind;
  readonly origin: StudioOrigin | null;
  readonly rail?: ReactNode;
  /** Le menu `⋯` (`StudioMoreMenu`), au bout de la barre. */
  readonly menu?: ReactNode;
  /** Le SOL de la scène (`StudioFloorLayer`). */
  readonly floor?: ReactNode;
  /** ✕ d'une RETOUCHE (#8416) — l'hôte referme la couche, aucune navigation. */
  readonly onCancel?: () => void;
  /** Ce que dit ce ✕ — « Abandonner la retouche » par défaut ; une
   * modification de publication (#9317) dit la sienne. */
  readonly cancelLabel?: string;
  /** UN OUTIL OUVERT (#8654) — la barre haute cède en fondu (`studioChrome`). */
  readonly chromeHidden?: boolean;
  readonly children: ReactNode;
}) {
  const lang = currentInterfaceLanguage();
  return (
    <main data-story-studio className="studio-shell relative flex h-dvh flex-col overflow-hidden" style={{ backgroundColor: 'var(--color-ios-surface)' }}>
      {floor}
      {/* LA BARRE AU PLUS HAUT (lot 6) — ✕ et ⋯ suivent la zone sûre du haut
          (`pt-safe`), et la scène monte avec eux. Ils ne passent pas DANS la barre d'état : iOS
          l'efface, le web ne le peut pas (l'horloge y resterait dessous). Lot 7 (#8482) :
          ils redescendent un peu (6 px), pour ne plus coller au bord haut. */}
      <header
        data-story-studio-top
        {...chromeFade(!chromeHidden)}
        className="relative z-20 mt-1.5 flex shrink-0 items-center gap-3 px-3 pt-safe pb-1"
      >
        {onCancel !== undefined ? (
          <MeeshyGlassButton
            label={cancelLabel ?? translate(lang, 'story.studio.retouch.cancel')}
            glyph={<Glyph name="x" size={18} />}
            onPress={onCancel}
            size={44}
            tone="theme"
            className="btn-press"
            data={{ 'data-story-retouch-cancel': '' }}
          />
        ) : (
          /* ✕ REFERME (#18335) : retour à l'écran d'où le studio s'est ouvert ; arrivé par l'adresse, il la remplace. */
          <Link
            replace
            onClick={(event) => {
              if (reelsExitOf(currentHistory()) !== 'back') return;
              event.preventDefault();
              window.history.back();
            }}
            to={origin === 'onboarding' ? 'onboarding' : kind === 'STORY' ? 'list' : 'feed'}
            aria-label={translate(lang, 'story.studio.cancel')}
            className={STUDIO_ROUND_HOST}
            style={STUDIO_ROUND_HOST_STYLE}
          >
            <StudioRoundFace glyph={<Glyph name="x" size={18} />} />
          </Link>
        )}
        {/* Aucun titre peint (maquette : ✕ et ⋯ seuls, « le type se choisit à
            l'ENVOI ») — il reste pour le lecteur d'écran. */}
        {rail ?? <span aria-hidden="true" className="flex-1" />}
        <h1 className="offscreen">{translate(lang, onCancel !== undefined ? 'story.studio.retouch.title' : TITLE_KEY[kind])}</h1>
        {menu}
      </header>
      {children}
    </main>
  );
}
