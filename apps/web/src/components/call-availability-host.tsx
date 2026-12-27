import { useEffect } from 'react';
import type { QueryClient } from '@tanstack/react-query';

import type { CallAvailabilityState } from '@meeshy/shared/types/call-availability';

import { loadCallAvailabilitySnapshot } from '@/lib/api/call-availability';
import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import type { WatchRealtime } from '@/lib/api/watch-realtime';
import { bindCallAvailabilityLive } from '@/lib/call-availability/call-availability-live';
import { announceCallAvailabilityOnPill } from '@/lib/call-availability/call-availability-pill';
import { callAvailabilityAnnouncementText } from '@/lib/call-availability/call-availability-view';
import { loadCallAvailabilityCatalog } from '@/lib/i18n-call-availability-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { knownPersonByIdInConversations } from '@/lib/profile/known-people-cache';
import { relationStates } from '@/lib/relations/relation-states';
import { pillAnnouncementStore, type PillAnnouncementStoreApi } from '@/lib/view/sync-pill-announcements';

/**
 * **« DISPO POUR UN APPEL » DE MES AMIS, REÇU SUR CET ONGLET** (#18743, TEL-07) — même forme que l'hôte de « je ne me
 * sens pas bien » (`unwell-host.tsx`) : il s'accroche à la socket vivante (et à chacune des suivantes) pour
 * `call-availability:updated` et `call-availability:cleared`, rattrape à chaque accroche, et confie chaque annonce servie
 * à la pastille, nommée par la liste des conversations déjà en cache. Il ne peint rien : l'en-tête, la fiche et le profil
 * lisent le cache. Aucune notification locale : le push part de la passerelle, composé et traduit par elle.
 */

const viewerIdOf = (): string | null => resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }).id ?? null;

const snapshotOf = (): Promise<ApiResult<readonly CallAvailabilityState[]>> => loadCallAvailabilitySnapshot(relationStates.deps);
const watchStates = relationStates.watch('call-availability');

export function announceCallAvailability({
  client,
  store,
  language,
  userId,
  now,
}: {
  readonly client: QueryClient;
  readonly store: PillAnnouncementStoreApi;
  readonly language: InterfaceLanguage;
  readonly userId: string;
  readonly now: number;
}): Promise<void> {
  return loadCallAvailabilityCatalog(language).then(
    () => {
      const person = knownPersonByIdInConversations(client, userId);
      const name = person === null ? null : (person.displayName ?? person.username);
      announceCallAvailabilityOnPill({ store, userId, text: callAvailabilityAnnouncementText(language, { name }), now });
    },
    () => undefined,
  );
}

export function CallAvailabilityHost({
  client = appQueryClient,
  store = pillAnnouncementStore,
  watch = watchStates,
  snapshot = snapshotOf,
  language = currentInterfaceLanguage,
}: {
  readonly client?: QueryClient;
  readonly store?: PillAnnouncementStoreApi;
  readonly watch?: WatchRealtime;
  readonly snapshot?: () => Promise<ApiResult<readonly CallAvailabilityState[]>>;
  readonly language?: () => InterfaceLanguage;
}) {
  useEffect(
    () =>
      watch((socket) =>
        bindCallAvailabilityLive({
          socket,
          client,
          viewerId: viewerIdOf,
          snapshot,
          announce: (userId) => void announceCallAvailability({ client, store, language: language(), userId, now: Date.now() }),
        }),
      ),
    [watch, client, store, snapshot, language],
  );
  return null;
}
