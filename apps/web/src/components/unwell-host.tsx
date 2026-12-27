import { useEffect } from 'react';
import type { QueryClient } from '@tanstack/react-query';

import type { UnwellState } from '@meeshy/shared/types/unwell';

import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { loadUnwellSnapshot } from '@/lib/api/unwell';
import { resolveViewer } from '@/lib/api/viewer';
import type { WatchRealtime } from '@/lib/api/watch-realtime';
import { loadUnwellCatalog } from '@/lib/i18n-unwell-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { knownPersonByIdInConversations } from '@/lib/profile/known-people-cache';
import { relationStates } from '@/lib/relations/relation-states';
import { bindUnwellLive } from '@/lib/unwell/unwell-live';
import { announceUnwellOnPill } from '@/lib/unwell/unwell-pill';
import { unwellAnnouncementText } from '@/lib/unwell/unwell-view';
import { pillAnnouncementStore, type PillAnnouncementStoreApi } from '@/lib/view/sync-pill-announcements';

/**
 * **« JE NE ME SENS PAS BIEN » DE MES SANGS, REÇU SUR CET ONGLET** (#18749, SAN-02) — même forme que l'hôte du sommeil
 * (`sleep-host.tsx`) : il s'accroche à la socket vivante (et à chacune des suivantes) pour `unwell:declared` et
 * `unwell:cleared`, rattrape à chaque accroche, et confie chaque annonce servie à la pastille, nommée par la liste des
 * conversations déjà en cache. Il ne peint rien : l'en-tête, la fiche et le profil lisent le cache. Aucune notification
 * locale : le push NEUTRE part de la passerelle, et ce client n'écrit jamais « ne se sent pas bien » dans une
 * notification système.
 */

const viewerIdOf = (): string | null => resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }).id ?? null;

const snapshotOf = (): Promise<ApiResult<readonly UnwellState[]>> => loadUnwellSnapshot(relationStates.deps);
const watchStates = relationStates.watch('unwell');

export function announceUnwell({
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
  return loadUnwellCatalog(language).then(
    () => {
      const person = knownPersonByIdInConversations(client, userId);
      const name = person === null ? null : (person.displayName ?? person.username);
      announceUnwellOnPill({ store, userId, text: unwellAnnouncementText(language, { name }), now });
    },
    () => undefined,
  );
}

export function UnwellHost({
  client = appQueryClient,
  store = pillAnnouncementStore,
  watch = watchStates,
  snapshot = snapshotOf,
  language = currentInterfaceLanguage,
}: {
  readonly client?: QueryClient;
  readonly store?: PillAnnouncementStoreApi;
  readonly watch?: WatchRealtime;
  readonly snapshot?: () => Promise<ApiResult<readonly UnwellState[]>>;
  readonly language?: () => InterfaceLanguage;
}) {
  useEffect(
    () =>
      watch((socket) =>
        bindUnwellLive({
          socket,
          client,
          viewerId: viewerIdOf,
          snapshot,
          announce: (userId) => void announceUnwell({ client, store, language: language(), userId, now: Date.now() }),
        }),
      ),
    [watch, client, store, snapshot, language],
  );
  return null;
}
