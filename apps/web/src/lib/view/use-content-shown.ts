import { useEffect } from 'react';

import { appContentFirst, type ContentFirst } from './content-first';

/**
 * La route libère la coquille dès que son contenu est montré — ou qu'elle sait qu'elle n'en montrera pas (introuvable,
 * refusée) — et en tout cas en partant : un lecteur quitté avant son média ne retient rien derrière lui.
 */
export function useContentShown(shown: boolean, gate: ContentFirst = appContentFirst): void {
  useEffect(() => {
    if (shown) gate.release();
  }, [shown, gate]);
  useEffect(() => () => gate.release(), [gate]);
}
