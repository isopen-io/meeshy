import { useState } from 'react';

/**
 * **LE REBOND SUIT UN CHANGEMENT D'ÉTAT, JAMAIS UN MONTAGE** — miroir de
 * `adaptiveSymbolBounce(value:)` d'iOS, qui ne joue qu'au changement de sa
 * valeur. Le compteur sert de clé au disque : chaque bascule remonte le disque
 * et rejoue l'animation, la première peinture n'en joue aucune. L'état se
 * corrige PENDANT le rendu (motif React « ajuster l'état sur une prop »), sans
 * effet ni rendu de rattrapage.
 */
export function usePopsOn<T>(value: T): number {
  const [seen, setSeen] = useState({ value, pops: 0 });
  if (!Object.is(seen.value, value)) {
    const next = { value, pops: seen.pops + 1 };
    setSeen(next);
    return next.pops;
  }
  return seen.pops;
}

export function usePops(lit: boolean): number {
  return usePopsOn(lit);
}
