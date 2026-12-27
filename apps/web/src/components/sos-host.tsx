import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import type { SosAckKind, SosOwnState, SosState } from '@meeshy/shared/types/sos';

import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { ackSos, loadOwnSos, loadSosSnapshot, type SosDeps } from '@/lib/api/sos';
import { resolveViewer } from '@/lib/api/viewer';
import type { WatchRealtime } from '@/lib/api/watch-realtime';
import { loadSosCatalog, translateSos, useSosCatalog } from '@/lib/i18n-sos-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useMinuteClock } from '@/lib/phone-call/use-phone-call';
import { knownPersonByIdInConversations } from '@/lib/profile/known-people-cache';
import { relationStates } from '@/lib/relations/relation-states';
import { SOS_STATES_QUERY_KEY, ackSosOptimistically, bindSosLive, servedSosEntries, sosStatesOf, type SosEntry, type SosPillKind, type SosStates } from '@/lib/sos/sos-live';
import { bindOwnSosLive } from '@/lib/sos/sos-own-live';
import { announceSosOnPill } from '@/lib/sos/sos-pill';
import { sosAnnouncementText, sosCardOf, type SosCard } from '@/lib/sos/sos-view';
import { pillAnnouncementStore, type PillAnnouncementStoreApi } from '@/lib/view/sync-pill-announcements';

import { SosGlyph } from './sos-glyph';

/**
 * **LE SOS DE MES SANGS, OÙ QUE JE SOIS** (#14148, SEC-01 ; accusé #21115, VIE-02) — même forme que l'hôte de la
 * chute détectée (`fall-host.tsx`) : il s'accroche à la socket vivante (et à chacune des suivantes) pour `sos:started`,
 * `sos:updated` et `sos:ended`, rattrape à chaque accroche, et confie chaque annonce à la pastille, nommée par la liste
 * des conversations déjà en cache. Il tient aussi mon propre SOS à jour (`sos-own-live.ts`).
 *
 * À la différence de la chute, il PEINT : tant qu'un SOS m'est servi, sa carte reste en haut de l'écran, sur toutes
 * les routes — à qui il est, depuis quand, « discret » (ne pas l'appeler à voix haute), la batterie, la position (un
 * lien vers la carte), « Vu : N · En route : M », et deux accusés en un geste. Les accusés sont OPTIMISTES : ils
 * comptent au geste, reviennent en arrière sur un refus, et le disent. L'arrivée se dit au lecteur d'écran
 * (`role="alert"` sur le titre seul : un compte qui change ne se ré-annonce pas). Aucun bouton pour fermer : la carte
 * part quand le SOS finit, expire ou ne m'est plus servi.
 */

const viewerIdOf = (): string | null => resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }).id ?? null;

type AckProblemKey = 'sos.ack.failed' | 'sos.ack.offline';

const ackFailure = (result: ApiResult<unknown>): AckProblemKey => (!result.ok && result.status === 0 ? 'sos.ack.offline' : 'sos.ack.failed');

const nameOf = (client: QueryClient, userId: string): string | null => {
  const person = knownPersonByIdInConversations(client, userId);
  return person === null ? null : (person.displayName ?? person.username);
};

export function announceSos({
  client,
  store,
  language,
  userId,
  kind,
  now,
}: {
  readonly client: QueryClient;
  readonly store: PillAnnouncementStoreApi;
  readonly language: InterfaceLanguage;
  readonly userId: string;
  readonly kind: SosPillKind;
  readonly now: number;
}): Promise<void> {
  return loadSosCatalog(language).then(
    () => announceSosOnPill({ store, userId, text: sosAnnouncementText(language, { name: nameOf(client, userId), kind }), kind, now }),
    () => undefined,
  );
}

function AckButton({ kind, label, pressed, onPress, children }: { readonly kind: SosAckKind; readonly label: string; readonly pressed: boolean; readonly onPress: () => void; readonly children: string }) {
  return (
    <button
      type="button"
      data-sos-ack={kind}
      aria-label={label}
      aria-pressed={pressed}
      disabled={pressed}
      onClick={onPress}
      className="btn-press grid flex-1 place-items-center rounded-card px-4 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60"
      style={{ minHeight: 44, backgroundColor: 'var(--color-on-state)', color: 'var(--color-error)', outlineColor: 'var(--color-on-state)' }}
    >
      {children}
    </button>
  );
}

export function SosCardView({
  userId,
  card,
  myAck,
  problem,
  language,
  onAck,
}: {
  readonly userId: string;
  readonly card: SosCard;
  readonly myAck: SosAckKind | null;
  readonly problem: AckProblemKey | null;
  readonly language: InterfaceLanguage;
  readonly onAck: (kind: SosAckKind) => void;
}) {
  const titleId = `sos-title-${userId}`;
  return (
    <section
      data-sos-card={userId}
      aria-labelledby={titleId}
      className="pointer-events-auto grid gap-2 rounded-card px-4 py-3 text-start shadow-lg"
      style={{ backgroundColor: 'var(--color-error)', color: 'var(--color-on-state)' }}
    >
      <div role="alert" className="flex items-start gap-2">
        <span className="pt-0.5">
          <SosGlyph ended={false} size={20} />
        </span>
        <span className="flex min-w-0 flex-col">
          <span id={titleId} className="text-body font-bold">
            {card.title}
          </span>
          {card.discreet === null ? null : <span className="text-caption font-semibold">{card.discreet}</span>}
        </span>
      </div>
      <div className="flex flex-col gap-0.5 text-caption">
        <span>{card.since}</span>
        {card.escalation === null ? null : <span>{card.escalation}</span>}
        {card.battery === null ? null : <span data-sos-battery="">{card.battery}</span>}
        {card.position === null ? null : (
          <a
            data-sos-map=""
            href={card.position.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center self-start font-semibold underline focus-visible:outline-2"
            style={{ minHeight: 44, color: 'inherit', outlineColor: 'var(--color-on-state)' }}
          >
            {card.position.label}
          </a>
        )}
        <span data-sos-counts="">{card.counts}</span>
      </div>
      <div className="flex gap-2">
        <AckButton kind="seen" label={translateSos(language, 'sos.ack.seenLabel')} pressed={myAck !== null} onPress={() => onAck('seen')}>
          {translateSos(language, 'sos.ack.seen')}
        </AckButton>
        <AckButton kind="coming" label={translateSos(language, 'sos.ack.comingLabel')} pressed={myAck === 'coming'} onPress={() => onAck('coming')}>
          {translateSos(language, 'sos.ack.coming')}
        </AckButton>
      </div>
      {problem === null ? null : (
        <span data-sos-ack-problem={problem} role="status" className="text-caption font-semibold">
          {translateSos(language, problem)}
        </span>
      )}
    </section>
  );
}

function useServedSos(client: QueryClient, now: number): readonly SosEntry[] {
  const { data } = useQuery(
    {
      queryKey: SOS_STATES_QUERY_KEY,
      queryFn: (): SosStates => sosStatesOf(client, Date.now()),
      enabled: false,
      select: (states: SosStates) => servedSosEntries(states, now),
    },
    client,
  );
  return data ?? [];
}

function SosBanner({ client, deps, language }: { readonly client: QueryClient; readonly deps: SosDeps; readonly language: InterfaceLanguage }) {
  const now = Math.max(useMinuteClock(), Date.now());
  const entries = useServedSos(client, now);
  const ready = useSosCatalog(language, entries.length > 0);
  const [problems, setProblems] = useState<Readonly<Record<string, AckProblemKey>>>({});
  if (entries.length === 0 || !ready) return null;
  const ack = async (userId: string, kind: SosAckKind): Promise<void> => {
    const rollback = ackSosOptimistically(client, userId, kind, Date.now());
    if (rollback === null) return;
    setProblems((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== userId)));
    const result = await ackSos(deps, userId, kind);
    if (result.ok) return;
    rollback();
    setProblems((current) => ({ ...current, [userId]: ackFailure(result) }));
  };
  return (
    <div
      data-sos-banner=""
      aria-label={translateSos(language, 'sos.region')}
      role="region"
      className="pointer-events-none fixed inset-x-0 top-0 z-[80] mx-auto grid w-full max-w-md gap-2 px-3"
      style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}
    >
      {entries.map((entry) => (
        <SosCardView
          key={entry.userId}
          userId={entry.userId}
          card={sosCardOf(entry, language, { name: nameOf(client, entry.userId), now })}
          myAck={entry.myAck}
          problem={problems[entry.userId] ?? null}
          language={language}
          onAck={(kind) => void ack(entry.userId, kind)}
        />
      ))}
    </div>
  );
}

const snapshotOf = (): Promise<ApiResult<readonly SosState[]>> => loadSosSnapshot(relationStates.deps);
const watchStates = relationStates.watch('sos');
/** Mon SOS n'a de destinataires qu'à partir de Proche : sans eux, il n'y a rien à relire (#26659). */
const ownSnapshotOf = async (): Promise<ApiResult<SosOwnState | null>> =>
  (await relationStates.reaches('sos')) ? loadOwnSos(apiDeps) : { ok: true, data: null };

export function SosHost({
  client = appQueryClient,
  store = pillAnnouncementStore,
  deps = apiDeps,
  watch = watchStates,
  snapshot = snapshotOf,
  ownSnapshot = ownSnapshotOf,
  language = currentInterfaceLanguage,
}: {
  readonly client?: QueryClient;
  readonly store?: PillAnnouncementStoreApi;
  readonly deps?: SosDeps;
  readonly watch?: WatchRealtime;
  readonly snapshot?: () => Promise<ApiResult<readonly SosState[]>>;
  readonly ownSnapshot?: () => Promise<ApiResult<SosOwnState | null>>;
  readonly language?: () => InterfaceLanguage;
}) {
  useEffect(
    () =>
      watch((socket) => {
        const unbindReader = bindSosLive({
          socket,
          client,
          viewerId: viewerIdOf,
          snapshot,
          announce: (userId, kind) => void announceSos({ client, store, language: language(), userId, kind, now: Date.now() }),
        });
        const unbindOwn = bindOwnSosLive({ socket, client, snapshot: ownSnapshot });
        return () => {
          unbindReader();
          unbindOwn();
        };
      }),
    [watch, client, store, snapshot, ownSnapshot, language],
  );
  return <SosBanner client={client} deps={deps} language={language()} />;
}
