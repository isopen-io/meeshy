import { useEffect, useMemo, useReducer, useSyncExternalStore } from 'react';

import { kernelLanguageAtHand, kernelTextOf, loadKernelCatalog, type KernelText } from '@/lib/i18n-kernel';
import { currentInterfaceLanguage, subscribeInterfaceLanguage } from '@/lib/interface-language';

/**
 * Les phrases du Kernel dans la langue du moment, pour un écran déjà ouvert quand elle change. Le temps qu'elles arrivent,
 * ou si le réseau ne les rend pas, celles qu'on a restent à l'écran.
 */
export function useCurrentKernelText(): KernelText {
  const language = useSyncExternalStore(subscribeInterfaceLanguage, currentInterfaceLanguage, currentInterfaceLanguage);
  const [, redraw] = useReducer((turn: number) => turn + 1, 0);
  useEffect(() => {
    let isHere = true;
    loadKernelCatalog(language).then(
      () => (isHere ? redraw() : undefined),
      () => undefined,
    );
    return () => {
      isHere = false;
    };
  }, [language]);
  const spoken = kernelLanguageAtHand(language);
  return useMemo(() => kernelTextOf(spoken), [spoken]);
}
