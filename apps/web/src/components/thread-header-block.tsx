import { useLayoutEffect, useRef, type HTMLAttributes, type RefObject } from 'react';

import { leaveAsCopy } from '@/lib/view/layer-copy';

/** Vrai tant que l'en-tête est là. Le nettoyage du parent court avant celui de ses blocs : quitter le fil le rend faux
 *  à temps, et rien de l'en-tête ne s'attarde sur l'écran suivant. */
export function useHeaderStays(): RefObject<boolean> {
  const stays = useRef(true);
  useLayoutEffect(() => {
    stays.current = true;
    return () => {
      stays.current = false;
    };
  }, []);
  return stays;
}

/**
 * UN BLOC DE L'EN-TÊTE QUI CÈDE SA PLACE À L'AUTRE (#18324) — sur téléphone, l'identité et la grappe d'actions
 * s'échangent. Celui qui arrive entre par sa propre animation ; une copie de celui qui part s'efface où il était, avec
 * celles des voisins que le même geste retire (`along`), mesurés avant que la rangée se referme.
 */
export function ThreadHeaderBlock({ stays, along, ...block }: HTMLAttributes<HTMLDivElement> & { readonly stays: RefObject<boolean>; readonly along?: string }) {
  const node = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(
    () => () => {
      const row = node.current?.parentElement;
      if (!stays.current || row === null || row === undefined) return;
      const neighbours = along === undefined ? [] : [...row.querySelectorAll<HTMLElement>(along)];
      [node.current, ...neighbours].forEach((leaving) => leaveAsCopy(leaving, { inPlace: true }));
    },
    [stays, along],
  );
  return <div ref={node} {...block} />;
}
