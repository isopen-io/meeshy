import { currentDeviceLocale } from '@/lib/api/client';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { currentInterfaceLanguage, subscribeInterfaceLanguage } from '@/lib/interface-language';
import { resolveReaderLanguages } from '@/lib/reader';

import { displayPrism } from './display-prism';
import { accountDisplay, defaultRules } from './use-display-languages';
import { accountDisplayStore } from './use-reader';

/**
 * TIENT `accountDisplayStore` À JOUR (#26314) — la session, la langue de
 * l'interface, le réglage du compte et les paires ouvertes par le serveur. La
 * liste ne change d'identité que si une de ces sources a changé : le cache de
 * requêtes parle bien plus souvent que le réglage.
 */
export function syncAccountDisplayLanguages(): () => void {
  let known: readonly unknown[] = [];
  const refresh = (): void => {
    const sources = [sessionStore.getState().session, currentInterfaceLanguage(), accountDisplay(), defaultRules()] as const;
    if (sources.every((source, index) => Object.is(source, known[index]))) return;
    known = sources;
    const [session, interfaceLanguage, account, rules] = sources;
    accountDisplayStore.setState({
      languages: displayPrism({
        accountDisplay: account,
        defaultRules: rules,
        interfaceLanguage,
        readerLanguages: resolveReaderLanguages({ source: apiDeps.source, session, deviceLocale: currentDeviceLocale() }),
      }),
    });
  };
  const stops = [sessionStore.subscribe(refresh), subscribeInterfaceLanguage(refresh), appQueryClient.getQueryCache().subscribe(refresh)];
  refresh();
  return () => stops.forEach((stop) => stop());
}
