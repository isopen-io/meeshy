import { useEffect } from 'react';
import type { QueryClient } from '@tanstack/react-query';

import type { SleepAnnouncement, SleepState } from '@meeshy/shared/types/sleep';

import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { loadSleepSnapshot } from '@/lib/api/sleep';
import { resolveViewer } from '@/lib/api/viewer';
import type { WatchRealtime } from '@/lib/api/watch-realtime';
import { loadSleepCatalog } from '@/lib/i18n-sleep-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { knownPersonByIdInConversations } from '@/lib/profile/known-people-cache';
import { relationStates } from '@/lib/relations/relation-states';
import { bindSleepLive } from '@/lib/sleep/sleep-live';
import { announceSleepOnPill } from '@/lib/sleep/sleep-pill';
import { sleepAnnouncementText } from '@/lib/sleep/sleep-view';
import { pillAnnouncementStore, type PillAnnouncementStoreApi } from '@/lib/view/sync-pill-announcements';

/**
 * **LE SOMMEIL DE MES PROCHES, REÇU SUR CET ONGLET** (#18740, TEL-04) — même forme que l'hôte d'« en appel »
 * (`phone-call-host.tsx`) : il s'accroche à la socket vivante (et à chacune des suivantes) pour `sleep:updated` et
 * `sleep:cleared`, rattrape à chaque accroche, et confie chaque annonce de réveil servie à la pastille, nommée par la
 * liste des conversations déjà en cache. Il ne peint rien : l'en-tête, la fiche et le profil lisent le cache.
 *
 * Le web ne RAPPORTE rien de lui-même : un navigateur ne voit ni la charge de nuit ni l'inactivité du téléphone. La
 * seule écriture est la correction à la main, dans « Moi ». Aucune notification : la feature n'en a pas.
 */

const viewerIdOf = (): string | null => resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }).id ?? null;

const snapshotOf = (): Promise<ApiResult<readonly SleepState[]>> => loadSleepSnapshot(relationStates.deps);
const watchStates = relationStates.watch('sleep');

export function announceSleep({
  client,
  store,
  language,
  userId,
  announcement,
  now,
}: {
  readonly client: QueryClient;
  readonly store: PillAnnouncementStoreApi;
  readonly language: InterfaceLanguage;
  readonly userId: string;
  readonly announcement: SleepAnnouncement;
  readonly now: number;
}): Promise<void> {
  return loadSleepCatalog(language).then(
    () => {
      const person = knownPersonByIdInConversations(client, userId);
      const name = person === null ? null : (person.displayName ?? person.username);
      announceSleepOnPill({ store, userId, text: sleepAnnouncementText(language, { name, announcement }), now });
    },
    () => undefined,
  );
}

export function SleepHost({
  client = appQueryClient,
  store = pillAnnouncementStore,
  watch = watchStates,
  snapshot = snapshotOf,
  language = currentInterfaceLanguage,
}: {
  readonly client?: QueryClient;
  readonly store?: PillAnnouncementStoreApi;
  readonly watch?: WatchRealtime;
  readonly snapshot?: () => Promise<ApiResult<readonly SleepState[]>>;
  readonly language?: () => InterfaceLanguage;
}) {
  useEffect(
    () =>
      watch((socket) =>
        bindSleepLive({
          socket,
          client,
          viewerId: viewerIdOf,
          snapshot,
          announce: (userId, announcement) => void announceSleep({ client, store, language: language(), userId, announcement, now: Date.now() }),
        }),
      ),
    [watch, client, store, snapshot, language],
  );
  return null;
}
