import { useEffect, useRef } from 'react';

/** Un secret en cours de saisie ne survit pas à l'onglet masqué : ni le code du Kernel, ni le mot de passe du compte. */
export function useForgetWhenHidden(forget: () => void): void {
  const latest = useRef(forget);
  latest.current = forget;
  useEffect(() => {
    const gone = (): void => latest.current();
    const hidden = (): void => {
      if (document.visibilityState === 'hidden') gone();
    };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', gone);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', gone);
    };
  }, []);
}
