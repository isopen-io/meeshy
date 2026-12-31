import { useLayoutEffect, useRef, type HTMLAttributes, type RefObject } from 'react';

import { leaveAsCopy } from '@/lib/view/layer-copy';

/** Vrai tant que l'hôte est là. Son nettoyage court avant celui de ses blocs : quitter l'écran le rend faux à temps, et
 *  rien ne s'attarde sur le suivant. */
export function useHostStays(): RefObject<boolean> {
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
 * UN BLOC DU FLUX QUI CÈDE SA PLACE (#18324) — l'en-tête du fil échange son identité et ses actions, « Nouvelle
 * conversation » retire son composeur de groupe. Ce qui arrive entre par sa propre animation ; une copie de ce qui part
 * s'efface où il était, avec celles des voisins que le même geste retire (`along`), mesurés avant que la place se referme.
 */
export function YieldingBlock({ stays, along, ...block }: HTMLAttributes<HTMLDivElement> & { readonly stays: RefObject<boolean>; readonly along?: string }) {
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
