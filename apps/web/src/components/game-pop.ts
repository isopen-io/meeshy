import { useEffect, useRef, useState, type RefObject } from 'react';

import { prefersReducedMotion } from '@/lib/view/reduced-motion';

import { playMeeshyRebound } from './kit/meeshy-motion';

/**
 * LE REBOND QUI CONFIRME UN GESTE (#25400) : chaque fois que `reached` passe de faux à vrai (coffre qui s'ouvre, étape
 * réclamée, Sceau pris, gel acheté), le compte avance. L'élément le porte en clé et en `data-game-pop` : il se remonte
 * et `gamePop` le pose d'un ressort franc (`styles/game.css`, sous « animations non réduites » seulement).
 */
export function useGamePop(reached: boolean): number {
  const was = useRef(reached);
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (reached && !was.current) setCount((current) => current + 1);
    was.current = reached;
  }, [reached]);
  return count;
}

export const gamePopAttributes = (count: number): Readonly<Record<'data-game-pop', string>> | Record<string, never> =>
  count === 0 ? {} : { 'data-game-pop': String(count) };

export function useGameRebound(element: RefObject<HTMLElement | null>, reached: boolean, { focus = false }: { readonly focus?: boolean } = {}): void {
  const was = useRef(reached);
  useEffect(() => {
    const arrived = reached && !was.current;
    was.current = reached;
    if (!arrived) return;
    playMeeshyRebound(element.current, prefersReducedMotion());
    if (focus) element.current?.focus();
  }, [element, reached, focus]);
}

export function useArrivalFocus(element: RefObject<HTMLElement | null>, reached: boolean): void {
  const was = useRef(reached);
  useEffect(() => {
    const arrived = reached && !was.current;
    was.current = reached;
    if (arrived) element.current?.focus();
  }, [element, reached]);
}
