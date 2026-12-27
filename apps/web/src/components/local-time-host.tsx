import { useEffect } from 'react';
import type { QueryClient } from '@tanstack/react-query';

import type { LocalTimeState } from '@meeshy/shared/types/local-time';

import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import { loadLocalTimeSnapshot, reportDeviceTimeZone } from '@/lib/api/local-time';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import type { WatchRealtime } from '@/lib/api/watch-realtime';
import { loadLocalTimeCatalog } from '@/lib/i18n-local-time-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { bindLocalTimeLive } from '@/lib/local-time/local-time-live';
import { announceLocalTimeOnPill } from '@/lib/local-time/local-time-pill';
import { bindTimeZoneReport, createTimeZoneReporter } from '@/lib/local-time/local-time-report';
import { localTimeAnnouncementText } from '@/lib/local-time/local-time-view';
import { knownPersonByIdInConversations } from '@/lib/profile/known-people-cache';
import { relationStates } from '@/lib/relations/relation-states';
import { pillAnnouncementStore, type PillAnnouncementStoreApi } from '@/lib/view/sync-pill-announcements';

/**
 * **L'HEURE LOCALE DE MES AMIS, REÇUE — ET LA MIENNE, RAPPORTÉE — SUR CET ONGLET** (#18739, TEL-03) — même forme que
 * l'hôte d'« en appel » (`phone-call-host.tsx`) : il s'accroche à la socket vivante (et à chacune des suivantes) pour
 * `local-time:updated` et `local-time:cleared`, rattrape à chaque accroche, et confie chaque annonce servie à la
 * pastille, nommée par la liste des conversations déjà en cache. Il ne peint rien : l'en-tête, la fiche et le profil
 * lisent le cache.
 *
 * À la différence d'« en appel », le web RAPPORTE : un navigateur connaît son fuseau. Il part au montage (un compte
 * connecté) et à chaque retour de visibilité, dédoublonné par un rapporteur UNIQUE pour l'onglet — un remontage ne
 * renvoie pas ce qui est déjà parti. Aucune notification : la feature n'en a pas.
 */

const viewerIdOf = (): string | null => resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }).id ?? null;

const snapshotOf = (): Promise<ApiResult<readonly LocalTimeState[]>> => loadLocalTimeSnapshot(relationStates.deps);
const watchStates = relationStates.watch('local-times');

const tabReporter = createTimeZoneReporter({ send: (timeZone) => reportDeviceTimeZone(apiDeps, timeZone) });

const reportOf = (): void => {
  const account = viewerIdOf();
  if (account !== null) void tabReporter(account);
};

export function announceLocalTime({
  client,
  store,
  language,
  userId,
  timeZone,
  now,
}: {
  readonly client: QueryClient;
  readonly store: PillAnnouncementStoreApi;
  readonly language: InterfaceLanguage;
  readonly userId: string;
  readonly timeZone: string;
  readonly now: number;
}): Promise<void> {
  return loadLocalTimeCatalog(language).then(
    () => {
      const person = knownPersonByIdInConversations(client, userId);
      const name = person === null ? null : (person.displayName ?? person.username);
      announceLocalTimeOnPill({ store, userId, text: localTimeAnnouncementText(language, { name, timeZone }), now });
    },
    () => undefined,
  );
}

export function LocalTimeHost({
  client = appQueryClient,
  store = pillAnnouncementStore,
  watch = watchStates,
  snapshot = snapshotOf,
  language = currentInterfaceLanguage,
  report = reportOf,
}: {
  readonly client?: QueryClient;
  readonly store?: PillAnnouncementStoreApi;
  readonly watch?: WatchRealtime;
  readonly snapshot?: () => Promise<ApiResult<readonly LocalTimeState[]>>;
  readonly language?: () => InterfaceLanguage;
  /** Rapporte le fuseau de ce navigateur (dédoublonné en aval). */
  readonly report?: () => void;
}) {
  useEffect(() => bindTimeZoneReport({ doc: document, report }), [report]);
  useEffect(
    () =>
      watch((socket) => {
        report();
        return bindLocalTimeLive({
          socket,
          client,
          viewerId: viewerIdOf,
          snapshot,
          announce: (userId, _announcement, state) => void announceLocalTime({ client, store, language: language(), userId, timeZone: state.timeZone, now: Date.now() }),
        });
      }),
    [watch, client, store, snapshot, language, report],
  );
  return null;
}
