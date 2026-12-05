import { useEffect, useState } from 'react';

import { isMyFriendsCatalogLoaded, loadMyFriendsCatalog } from './i18n-my-friends-catalog';
import type { InterfaceLanguage } from './interface-language';

/**
 * Le catalogue chargé à la demande : `false` tant qu'il n'est pas là, puis le
 * rendu suivant le lit de façon synchrone. La route le précharge avec son
 * écran ; le crochet couvre l'écran monté sans elle et le changement de langue.
 */
export function useMyFriendsCatalog(language: InterfaceLanguage): boolean {
  const [, setLoaded] = useState<InterfaceLanguage | null>(null);
  useEffect(() => {
    if (isMyFriendsCatalogLoaded(language)) return undefined;
    let live = true;
    loadMyFriendsCatalog(language).then(
      () => {
        if (live) setLoaded(language);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [language]);
  return isMyFriendsCatalogLoaded(language);
}
