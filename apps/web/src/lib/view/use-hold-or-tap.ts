import { useRef, type PointerEvent } from 'react';

import { useLongPress } from './long-press';

/** Un toucher fait un geste, l'appui long (clic droit, touche Menu, Maj+F10) en fait un second, et le relâcher n'ajoute pas le premier. */
export function useHoldOrTap<T extends HTMLElement>({ onTap, onHold }: { readonly onTap: () => void; readonly onHold: (() => void) | null }) {
  const held = useRef(false);
  const holding = useRef(false);
  const longPress = useLongPress({
    enabled: onHold !== null,
    onOpen: () => {
      held.current = holding.current;
      onHold?.();
    },
  });
  const release = (): void => {
    holding.current = false;
    longPress.onPointerUp();
  };
  return {
    ...longPress,
    onPointerDown: (event: PointerEvent<T>): void => {
      holding.current = event.button === 0;
      held.current = false;
      longPress.onPointerDown(event);
    },
    onPointerUp: release,
    onPointerCancel: release,
    onClick: (): void => {
      if (held.current) {
        held.current = false;
        return;
      }
      onTap();
    },
  };
}
