import { useEffect, useState } from 'react';

/** Un plateau COURT : un téléphone en paysage, là où une vidéo se regarde. */
export const SHORT_STAGE_QUERY = '(max-height: 480px)';

const query = (): MediaQueryList | null => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(SHORT_STAGE_QUERY) : null);

/** `true` tant que la fenêtre est trop basse pour porter la colonne d'actions entière ; suit la rotation. */
export function useShortStage(): boolean {
  const [short, setShort] = useState(() => query()?.matches === true);
  useEffect(() => {
    const list = query();
    if (list === null) return undefined;
    const sync = (): void => setShort(list.matches);
    sync();
    list.addEventListener('change', sync);
    return () => list.removeEventListener('change', sync);
  }, []);
  return short;
}
