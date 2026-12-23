import { useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react';

import { GlyphSvg } from './glyph';
import { PopOn } from './toggle-pop';
import { THREAD_MENU_GLYPHS } from './glyphs-thread-menu';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { isContextMenuKey, useLongPress } from '@/lib/view/long-press';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';

type Loader = () => Promise<unknown>;

/** Ce que l'ouverture attendait : la feuille, son catalogue et son peintre. */
const loadAtelier: Loader = () =>
  Promise.all([
    import('@/routes/thread-export-sheet'),
    import('@/lib/export/message-card-paint'),
    import('@/lib/i18n-export-card-catalog').then(async ({ loadExportCardCatalog }) => loadExportCardCatalog((await import('@/lib/interface-language')).currentInterfaceLanguage())),
  ]);

export function createImagerPreload(load: Loader = loadAtelier): () => void {
  const state: { asked: Promise<unknown> | null } = { asked: null };
  return () => {
    if (state.asked !== null) return;
    state.asked = load().catch(() => {
      state.asked = null;
    });
  };
}

/** Au doigt posé ou au survol : l'atelier est là quand le toucher se termine. */
export const preloadImager = createImagerPreload();

/** Ce que le geste étale sur son bouton — vide quand l'export rapide n'est pas offert. */
export type ImagerQuickProps = {
  readonly onPointerDown?: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerMove?: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerUp?: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerCancel?: (event: PointerEvent<HTMLElement>) => void;
  readonly onContextMenu?: (event: MouseEvent<HTMLElement>) => void;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  readonly 'aria-keyshortcuts'?: string;
  readonly 'aria-description'?: string;
};

/**
 * LES DEUX GESTES D'« IMAGER » (#21836, #25596) — miroir
 * `ImagerWandButton.swift` : le toucher ouvre l'atelier, l'appui long
 * « Imager rapide » exporte au format par défaut. Le geste est celui de tout
 * l'appui long du web (`useLongPress`, D-209) : même durée, même tolérance,
 * même vibration, le clic droit et ses deux touches clavier — la touche menu
 * et Maj+F10 —, que `aria-keyshortcuts` annonce au lecteur d'écran avec le nom
 * de l'action. La pression tenue reste celle de l'hôte (le hook n'en pose pas
 * une seconde) ; l'export se confirme par un rebond franc (`quickCount`), puis
 * par l'atelier en mode rapide et son annonce.
 *
 * Écrit UNE fois pour les quatre surfaces d'iOS — la carte du fil, la fiche
 * d'une publication, la cible d'un commentaire et le rail du réel plein écran :
 * chacune garde son bouton, son glyphe et sa cible, et étale ce geste.
 *
 * Le `click` qui suit le relâcher d'un appui long n'ouvre pas l'atelier en
 * plus. Seul un appui au doigt ou à la souris arme cet avalement : une touche
 * ne relâche aucun `click`, et Entrée après Maj+F10 doit encore ouvrir.
 */
export function useImagerGesture({ onImager, onImagerQuick }: { readonly onImager: (() => void) | undefined; readonly onImagerQuick: (() => void) | undefined }) {
  const [quickCount, setQuickCount] = useState(0);
  const heldOpen = useRef(false);
  const pointerDown = useRef(false);
  const press = useLongPress({
    enabled: onImagerQuick !== undefined,
    pressFeedback: false,
    onOpen: () => {
      if (onImagerQuick === undefined) return false;
      heldOpen.current = pointerDown.current;
      setQuickCount((count) => count + 1);
      onImagerQuick();
      return true;
    },
  });
  const quick: ImagerQuickProps =
    onImagerQuick === undefined
      ? {}
      : {
          ...press,
          onPointerDown: (event: PointerEvent<HTMLElement>) => {
            heldOpen.current = false;
            pointerDown.current = true;
            press.onPointerDown(event);
          },
          onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
            if (!isContextMenuKey(event)) heldOpen.current = false;
            pointerDown.current = false;
            press.onKeyDown(event);
          },
          'aria-keyshortcuts': 'ContextMenu Shift+F10',
          'aria-description': translate(currentInterfaceLanguage(), 'message.menu.exportQuick'),
        };
  const onClick = () => {
    pointerDown.current = false;
    if (heldOpen.current) {
      heldOpen.current = false;
      return;
    }
    onImager?.();
  };
  return { quick, onClick, quickCount };
}

/** La baguette d'une rangée d'actions de publication — la carte du fil et la fiche. */
export function ImagerWand({ ink, onImager, onImagerQuick }: { readonly ink: string; readonly onImager: () => void; readonly onImagerQuick: (() => void) | undefined }) {
  const { quick, onClick, quickCount } = useImagerGesture({ onImager, onImagerQuick });
  return (
    <button
      type="button"
      data-feed-gesture="imager"
      aria-label={translate(currentInterfaceLanguage(), 'media.viewer.imager')}
      onPointerDownCapture={preloadImager}
      {...quick}
      onClick={onClick}
      className={`${PRESS_FEEDBACK} ms-auto grid place-items-center rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2`}
      style={{ color: ink, minHeight: 44, minWidth: 44, outlineColor: 'var(--color-ios-brand)' }}
    >
      <PopOn value={quickCount} className="grid place-items-center">
        <GlyphSvg glyph={THREAD_MENU_GLYPHS.magicWand} size={19} />
      </PopOn>
    </button>
  );
}
