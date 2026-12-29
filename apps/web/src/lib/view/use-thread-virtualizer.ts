import type { RefObject } from 'react';
import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual';

import type { ConversationReadingMode } from '@meeshy/shared/types/reading-modes';

import type { PlacedMessage } from '@/lib/grouping';
import { threadRowKeyOf } from './use-arrival-motion';
import { threadRowEstimateOf, useHeadAnchor } from './use-older-messages';

/**
 * LA VIRTUALISATION DU FIL — la seule chose qui tienne un fil de cinq cents
 * messages sur une WebView Android d'entrée de gamme (#5446).
 *
 * Sans elle, cinq cents bulles sont cinq cents sous-arbres montés, mesurés et
 * repeints à chaque défilement. Le symptôme n'est pas une erreur : c'est un
 * fil qui met deux secondes à s'ouvrir puis saccade — exactement la lenteur
 * que la charte du dépôt classe comme un BUG, pas comme une dette.
 *
 * `measureElement` plutôt qu'une hauteur fixe : les bulles n'ont PAS de
 * hauteur commune (un mot contre un paragraphe, une image, un vocal, un
 * séparateur de jour porté par la cellule). Une estimation fixe ferait sauter
 * la barre de défilement à chaque mesure réelle — le défaut le plus visible
 * d'une virtualisation naïve, et celui qu'un banc de bulles identiques ne
 * révèle jamais.
 *
 * Le positionnement est un `translateY`, jamais un `top` : la même discipline
 * que la Lentille — seuls `transform` et `opacity` bougent.
 *
 * EN RÉSUMÉ, IL SE DÉSABONNE (#5783) : aucune rangée n'y est montée, et chaque
 * image de défilement re-rendait tout l'écran pour rien. Le saut différé d'une
 * sortie du Résumé (`useThreadJump`) attend déjà le retour des rangées.
 */
export function useThreadVirtualizer(params: {
  readonly scroller: RefObject<HTMLElement | null>;
  readonly placed: readonly PlacedMessage[];
  readonly mode: ConversationReadingMode;
}): Virtualizer<HTMLElement, Element> {
  const { scroller, placed, mode } = params;
  /* L'ANCRE D'UNE PAGE PRÉFIXÉE est tenue par le virtualiseur lui-même, au
     rendu qui l'insère (#9216, #9219) — doc-comment de `useOlderMessages`. */
  const anchorTo = useHeadAnchor(placed[0]?.message.id);
  return useVirtualizer<HTMLElement, Element>({
    count: placed.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => threadRowEstimateOf({ mode, head: placed[index]?.head ?? false }),
    overscan: 6,
    getItemKey: (index) => (placed[index] === undefined ? index : threadRowKeyOf(placed[index].message)),
    anchorTo,
    enabled: mode !== 'summary',
  });
}
