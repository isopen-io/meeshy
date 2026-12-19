import { useCallback, useMemo, useRef, useState } from 'react';

import type { OpenOrigin } from '@meeshy/shared/types/content-reach';

import { detailSheetSearchOf } from './content-open';

/**
 * **L'HÔTE DE LA FEUILLE DE DÉTAIL D'UNE PUBLICATION** (#21167, planche
 * `docs/product/planche-carte-publication-en-conversation.html` § 7.2) —
 * toucher la carte d'un contenu ouvre son détail AU-DESSUS de la conversation,
 * comme iOS et Android (#16676) : la conversation reste derrière, et la
 * fermeture y ramène, focus compris.
 *
 * - **LA PROVENANCE** que la vue portera est celle de l'adresse que la carte
 *   désigne (`detailSheetSearchOf`) : la feuille n'a pas d'adresse, la loi
 *   de la vue reste une.
 * - **UN LIEN SUIVI** (`/l/<jeton>`) compte son clic à l'ouverture, comme la
 *   page de redirection le comptait : le partageur ne perd pas ses chiffres
 *   parce que la carte n'y passe plus.
 * - **LE FOCUS REVIENT À LA CARTE** (`returnFocus`) : nommé par l'hôte, parce
 *   que Safari ne donne pas le focus à un lien cliqué.
 *
 * - **UNE FERMETURE NE VAUT QUE POUR SON OUVERTURE** : le `<dialog>` démonté
 *   par le retour du navigateur émet son `close` plus tard, parfois après que
 *   la carte a été touchée de nouveau (mesuré dans Chromium,
 *   `check-publication-detail-sheet.mjs`) — il refermait la feuille suivante.
 *
 * `open` et `close` gardent leur identité (motif `useCommentsSheetHost`) : le
 * compteur de clics est lu par référence, jamais une dépendance.
 */
export type PublicationDetailRequest = {
  readonly postId: string;
  /** Le jeton du lien suivi qui a mené au contenu ; `null` pour une adresse directe. */
  readonly trackingToken: string | null;
  /** L'élément à qui rendre le focus à la fermeture. */
  readonly invoker: HTMLElement | null;
};

export type PublicationDetailOpening = {
  readonly postId: string;
  /** La requête que la navigation aurait portée — la provenance de la vue s'y lit. */
  readonly search: URLSearchParams;
  readonly returnFocus: HTMLElement | null;
};

export type PublicationDetailSheetHost = {
  /** `null` ⇒ fermée. */
  readonly opened: PublicationDetailOpening | null;
  readonly open: (request: PublicationDetailRequest) => void;
  /** Ferme CETTE ouverture : une fermeture tardive de la précédente ne referme pas la suivante. */
  readonly close: (opening: PublicationDetailOpening) => void;
};

export function usePublicationDetailSheet(options: {
  readonly origin: OpenOrigin;
  readonly countTrackedClick: (token: string) => void;
}): PublicationDetailSheetHost {
  const [opened, setOpened] = useState<PublicationDetailOpening | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const open = useCallback((request: PublicationDetailRequest) => {
    const { origin, countTrackedClick } = optionsRef.current;
    if (request.trackingToken !== null) countTrackedClick(request.trackingToken);
    setOpened({
      postId: request.postId,
      search: detailSheetSearchOf({ origin, trackingToken: request.trackingToken }),
      returnFocus: request.invoker,
    });
  }, []);
  const close = useCallback((opening: PublicationDetailOpening) => setOpened((current) => (current === opening ? null : current)), []);

  return useMemo(() => ({ opened, open, close }), [opened, open, close]);
}
