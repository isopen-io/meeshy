import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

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

/**
 * Le rebond REJOUÉ sur un élément qui ne se remonte pas (le bouton qui garde le focus) : à partir du deuxième, le
 * marqueur part puis revient à l'image suivante, ce qui relance l'animation sans toucher au nœud.
 */
export function useGamePopReplay(element: RefObject<Element | null>, count: number): void {
  useLayoutEffect(() => {
    const node = element.current;
    if (count < 2 || node === null) return undefined;
    node.removeAttribute('data-game-pop');
    const frame = requestAnimationFrame(() => node.setAttribute('data-game-pop', String(count)));
    return () => cancelAnimationFrame(frame);
  }, [element, count]);
}

/** Le même rebond quand un compteur MONTE (un gel de plus) ; une baisse ne rebondit pas. */
export function useGameRise(value: number): number {
  const was = useRef(value);
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (value > was.current) setCount((current) => current + 1);
    was.current = value;
  }, [value]);
  return count;
}
