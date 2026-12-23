import { useRef, useState } from 'react';

import { isBubbleTap, releaseVelocity, type Point, type PointerSample } from './call-bubble';

export type BubblePointer = { readonly pointerId: number; readonly clientX: number; readonly clientY: number; readonly timeStamp: number };

/** Le trajet d'un glissé lâché : le déplacement, l'élan des derniers instants, et celui lu jusqu'au lâcher. */
export type BubbleLift = { readonly moved: Point; readonly velocity: Point; readonly atLift: Point };

const sample = ({ clientX, clientY, timeStamp }: BubblePointer): PointerSample => ({ x: clientX, y: clientY, t: timeStamp });

/** LE GLISSÉ de la vignette : le doigt rend une pose (`drag`), le lâcher rend le trajet ; un toucher ne bouge rien. */
export function useBubbleDrag() {
  const [drag, setDrag] = useState<Point | null>(null);
  const start = useRef<Point | null>(null);
  const trail = useRef<readonly PointerSample[]>([]);
  const dragged = useRef(false);

  const press = (input: BubblePointer) => {
    start.current = { x: input.clientX, y: input.clientY };
    trail.current = [sample(input)];
    dragged.current = false;
  };
  /** Un autre geste prend la main (le pincement) : la pose s'en va, et le clic qui suit n'ouvre pas. */
  const abandon = () => {
    start.current = null;
    dragged.current = true;
    setDrag(null);
  };
  const move = (input: BubblePointer): Point | null => {
    if (start.current === null) return null;
    const moved = { x: input.clientX - start.current.x, y: input.clientY - start.current.y };
    trail.current = [...trail.current.slice(-5), sample(input)];
    if (!dragged.current && isBubbleTap(moved)) return null;
    dragged.current = true;
    setDrag(moved);
    return moved;
  };
  const lift = (input: BubblePointer): BubbleLift | null => {
    const moved = drag;
    start.current = null;
    setDrag(null);
    if (moved === null || !dragged.current) return null;
    const velocity = releaseVelocity(trail.current);
    /* Le doigt arrêté avant de lâcher ne « jette » rien : la vitesse se lit jusqu'au lâcher. */
    const atLift = releaseVelocity([...trail.current, sample(input)]);
    trail.current = [];
    return { moved, velocity, atLift };
  };
  /** Le clic qui suit un geste n'ouvre pas l'appel ; une seule fois. */
  const consumeTap = (): boolean => {
    if (!dragged.current) return true;
    dragged.current = false;
    return false;
  };
  return { drag, press, abandon, move, lift, consumeTap };
}
