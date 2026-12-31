import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

/** Rend `true` tant que l'hôte est à l'écran. Le corps de l'effet RELÈVE le drapeau : `<StrictMode>` joue montage, nettoyage, remontage. */
export function useMounted(): () => boolean {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useCallback(() => mounted.current, []);
}

/**
 * **`useState` DONT L'ÉCRITURE SE TAIT QUAND L'HÔTE EST PARTI** (#22338) — pour un état qu'une réponse
 * tardive pose (`await`, `.then`, minuteur) : un nettoyage de démontage ne peut rien contre un appel qui
 * n'a pas encore eu lieu, le drapeau si. Un état écrit seulement par un geste du DOM garde `useState`.
 */
export function useMountedState<T>(initial: T | (() => T)): readonly [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState(initial);
  const mounted = useMounted();
  const write = useCallback<Dispatch<SetStateAction<T>>>((next) => {
    if (mounted()) setValue(next);
  }, [mounted]);
  return [value, write];
}
