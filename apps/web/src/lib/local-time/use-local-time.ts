import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { appQueryClient } from '@/lib/api/query-client';
import { useLocalTimeCatalog } from '@/lib/i18n-local-time-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { LOCAL_TIME_ZONES_QUERY_KEY, localTimeZonesOf, servedLocalTimeZone, type LocalTimeZones } from './local-time-live';
import { deviceTimeZone } from './local-time-report';
import { localTimeDetail, localTimeHeadline, shownLocalTimeZone } from './local-time-view';

/**
 * **L'HEURE LOCALE D'UN AMI, PRÊTE À PEINDRE** (#18739, TEL-03) — l'en-tête d'un direct, la fiche et le profil
 * OBSERVENT le cache (`enabled: false` : jamais une requête de leur fait, jamais un spinner). Une horloge calée sur la
 * minute RONDE fait passer « 3:10 » à « 3:11 » à l'instant où l'Ami le voit, et relit la règle « son décalage diffère
 * du mien » à chaque minute : un passage à l'heure d'été fait apparaître ou disparaître la ligne. Le catalogue ne se
 * charge que si une heure est à montrer.
 */

const MINUTE_MS = 60_000;

/** L'horloge qui avance à chaque minute ronde, comme celle du téléphone de l'Ami. */
export function useWallMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setTimeout(() => setNow(Date.now()), MINUTE_MS - (now % MINUTE_MS) + 20);
    return () => clearTimeout(timer);
  }, [now]);
  return now;
}

export function useLocalTimeZone(userId: string | undefined, client: QueryClient = appQueryClient): string | null {
  const { data } = useQuery(
    {
      queryKey: LOCAL_TIME_ZONES_QUERY_KEY,
      queryFn: (): LocalTimeZones => localTimeZonesOf(client),
      enabled: false,
      select: (zones: LocalTimeZones) => servedLocalTimeZone(zones, userId),
    },
    client,
  );
  return data ?? null;
}

export type ShownLocalTimeOptions = {
  readonly client?: QueryClient;
  /** Mon fuseau ; par défaut celui du navigateur. Un témoin l'épingle pour ne pas dépendre du poste. */
  readonly mine?: string | null;
};

/** Son fuseau quand il diffère du mien À L'INSTANT, avec l'instant qui l'a décidé, catalogue prêt ; sinon `null`. */
function useShownLocalTime(userId: string | undefined, language: InterfaceLanguage, { client = appQueryClient, mine }: ShownLocalTimeOptions) {
  const now = Math.max(useWallMinute(), Date.now());
  const theirs = useLocalTimeZone(userId, client);
  const shown = shownLocalTimeZone({ mine: mine === undefined ? deviceTimeZone() : mine, theirs, now });
  const ready = useLocalTimeCatalog(language, shown !== null);
  return shown === null || !ready ? null : { timeZone: shown, now };
}

/** « Il est 3:10 chez Awa », pour la ligne d'en-tête d'un direct ; absente quand l'heure est la même. */
export function useLocalTimeHeadline(userId: string | undefined, name: string, language: InterfaceLanguage, options: ShownLocalTimeOptions = {}): string | undefined {
  const shown = useShownLocalTime(userId, language, options);
  return shown === null ? undefined : localTimeHeadline(language, { name, ...shown });
}

/** « 3:10 (UTC+9) », pour la fiche et le profil ; absente quand l'heure est la même. */
export function useLocalTimeDetail(userId: string | undefined, language: InterfaceLanguage, options: ShownLocalTimeOptions = {}): string | undefined {
  const shown = useShownLocalTime(userId, language, options);
  return shown === null ? undefined : localTimeDetail(language, shown);
}
