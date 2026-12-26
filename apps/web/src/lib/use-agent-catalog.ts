import { useEffect, useState } from 'react';

import { isAgentCatalogLoaded, loadAgentCatalog } from './i18n-agent-catalog';
import type { InterfaceLanguage } from './interface-language';

/** `true` une fois les libellés de l'agent chargés ; d'ici là, l'hôte ne peint rien. */
export function useAgentCatalog(language: InterfaceLanguage): boolean {
  const [, setLoaded] = useState<InterfaceLanguage | null>(null);
  useEffect(() => {
    if (isAgentCatalogLoaded(language)) return undefined;
    let live = true;
    loadAgentCatalog(language).then(
      () => {
        if (live) setLoaded(language);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [language]);
  return isAgentCatalogLoaded(language);
}
