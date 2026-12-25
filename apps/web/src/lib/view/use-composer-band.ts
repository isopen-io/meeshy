import { useEffect, useRef, useState, type RefObject } from 'react';

import { bandOccupant, type BandOccupant } from '@/lib/send/composer-field-band';

import { onComposerPanelCloseRequest } from './composer-panel-close';
import type { ComposerTranslationOffer } from './use-composer-translation-offer';
import type { ComposerWand } from './use-composer-wand';

/**
 * LES OUTILS DE LA LIGNE ET LEUR BANDE (#24424) — le menu de la baguette, le rail d'emojis et le panneau (+).
 *
 * - UN SEUL OCCUPANT (`bandOccupant`, jumelle d'iOS `ComposerFieldBandOccupant`) : ouvrir un outil referme les autres,
 *   et la bande est vide quand le panneau (+) est ouvert ou qu'une prise tourne.
 * - UN MENU DE LA LIGNE GARDE LA LIGNE AU FOCUS (retour porteur #24546, iOS `ComposerLineMenuFocus`) : ouvert quand le
 *   champ avait le focus, le menu prend le focus (le patron « menu » l'exige) mais la ligne reste dans son état « au
 *   focus » (`lineHeld`), et le focus revient au champ à la fermeture. Ouvert champ au repos, il revient à la baguette.
 *   Une fermeture qui laisse le focus perdu (la ligne choisie démontée, la baguette touchée) le rend aussi.
 */
export type ComposerBand = {
  readonly occupant: BandOccupant;
  readonly emojiRailOpen: boolean;
  /** La ligne reste « au focus » pendant qu'un menu ouvert depuis le champ tient le focus. */
  readonly lineHeld: boolean;
  /** Où le focus revient quand le menu se ferme : le champ s'il l'avait, sinon la baguette. */
  readonly returnFocusTo: () => HTMLElement | null;
  readonly wandDoor: () => HTMLButtonElement | null;
  readonly toggleWand: () => void;
  readonly toggleEmojiRail: () => void;
  readonly togglePanel: () => void;
};

const focusLost = (): boolean => {
  const active = document.activeElement;
  return active === null || active === document.body || !active.isConnected;
};

export function useComposerBand({
  wand,
  panelOpen,
  setPanelOpen,
  recording,
  offer,
  mentionsOpen,
  languageAsked,
  field,
  root,
}: {
  readonly wand: ComposerWand;
  readonly panelOpen: boolean;
  readonly setPanelOpen: (open: boolean) => void;
  readonly recording: boolean;
  readonly offer: ComposerTranslationOffer;
  readonly mentionsOpen: boolean;
  readonly languageAsked: boolean;
  readonly field: RefObject<HTMLTextAreaElement | null>;
  readonly root: RefObject<HTMLElement | null>;
}): ComposerBand {
  const [emojiRailOpen, setEmojiRailOpen] = useState(false);
  const [menuHoldsFocus, setMenuHoldsFocus] = useState(false);
  const wandDoor = () => root.current?.querySelector<HTMLButtonElement>('[data-composer-door="wand"]') ?? null;
  const returnFocusTo = (): HTMLElement | null => (menuHoldsFocus ? field.current : wandDoor());

  /* Le fil demande la fermeture du panneau sur un lancé fort (#26167). */
  useEffect(() => {
    const element = root.current;
    if (!panelOpen || element === null) return undefined;
    return onComposerPanelCloseRequest(element, () => setPanelOpen(false));
  }, [panelOpen, setPanelOpen, root]);

  const wasOpen = useRef(false);
  useEffect(() => {
    if (wand.open) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const target = returnFocusTo();
    setMenuHoldsFocus(false);
    if (focusLost()) target?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- la FERMETURE du menu seule rend le focus.
  }, [wand.open]);

  const occupant = bandOccupant({ recording, panelOpen, mentionsOpen, languageAsked, wandOpen: wand.open, translationOffered: offer.kind !== 'none', emojiRailOpen });
  return {
    occupant,
    emojiRailOpen,
    lineHeld: wand.open && menuHoldsFocus,
    returnFocusTo,
    wandDoor,
    toggleWand: () => {
      if (wand.open) return wand.close();
      setMenuHoldsFocus(field.current !== null && document.activeElement === field.current);
      setEmojiRailOpen(false);
      setPanelOpen(false);
      wand.toggle();
    },
    toggleEmojiRail: () => {
      /* Ouvert mais caché par l'offre, le rail se MONTRE : le demander referme l'offre. */
      const opening = !emojiRailOpen || occupant === 'translationOffer';
      setEmojiRailOpen(opening);
      if (!opening) return;
      if (occupant === 'translationOffer') offer.port?.tell('closed');
      wand.close();
      setPanelOpen(false);
    },
    togglePanel: () => {
      const opening = !panelOpen;
      setPanelOpen(opening);
      if (!opening) return;
      wand.close();
      setEmojiRailOpen(false);
    },
  };
}
