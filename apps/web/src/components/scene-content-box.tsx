import type { CSSProperties, ReactNode, Ref } from 'react';

import { SCENE_CONTENT_CARD } from '@meeshy/shared/utils/scene-content-card';

import { cardUnit, SCENE_SIDE } from '@/lib/canvas/link-face-style';

/**
 * LA BOÎTE d'une publication posée sur une scène (#26806) — sa taille est FIXE
 * et connue avant toute réponse : la carte ne bouge jamais, ni pendant que son
 * module se charge, ni quand la publication arrive, ni quand elle est refusée.
 */
export function SceneContentBox({ side, state, boxRef, children }: { readonly side: string; readonly state: string; readonly boxRef?: Ref<HTMLSpanElement>; readonly children?: ReactNode }) {
  const style: CSSProperties & { readonly [SCENE_SIDE]?: string } = {
    [SCENE_SIDE]: side,
    width: cardUnit(SCENE_CONTENT_CARD.width),
    height: cardUnit(SCENE_CONTENT_CARD.height),
    borderRadius: cardUnit(SCENE_CONTENT_CARD.cornerRadius),
    backgroundColor: 'var(--ios-indigo-50)',
  };
  return (
    <span data-scene-content={state} {...(boxRef === undefined ? {} : { ref: boxRef })} className="flex flex-col overflow-hidden text-start" style={style}>
      {children}
    </span>
  );
}
