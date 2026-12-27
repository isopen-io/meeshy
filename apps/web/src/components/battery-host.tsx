import { useEffect, useRef, useState } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { useStore } from 'zustand';

import type { BatteryAskAnswer } from '@meeshy/shared/types/battery-constants';
import type { BatteryAnnouncement, BatteryAskAnsweredEventData, BatteryReaderState } from '@meeshy/shared/types/battery';

import { loadBatterySnapshot, type BatteryDeps } from '@/lib/api/battery';
import { answerBatteryCharge, canReportBattery, readOwnBattery, type BatteryAnswerOutcome, type BatteryNavigator } from '@/lib/api/battery-ask';
import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import type { WatchRealtime } from '@/lib/api/watch-realtime';
import { batteryAskOfIntent, listenBatteryAskIntentsInBrowser, type BatteryAskIntent } from '@/lib/battery/battery-ask-intent';
import { batteryAskOfNotification, batteryAskStore, bindBatteryAskLive, closeBatteryAsk, openBatteryAsk, type BatteryAskStoreApi } from '@/lib/battery/battery-ask-live';
import { batteryStateOf, bindBatteryLive } from '@/lib/battery/battery-live';
import { announceBatteryAnswerOnPill, announceBatteryNotification, announceBatteryOnPill } from '@/lib/battery/battery-pill';
import { batteryAnnouncementText } from '@/lib/battery/battery-view';
import { loadBatteryCatalog, translateBattery, useBatteryCatalog } from '@/lib/i18n-battery-catalog';
import type { SocketClient } from '@/lib/net/socket';
import { handBatteryAnnouncer, handBatteryAskOpener } from '@/lib/notifications/in-app-banner';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { knownPersonByIdInConversations } from '@/lib/profile/known-people-cache';
import { relationStates } from '@/lib/relations/relation-states';
import { pillAnnouncementStore, type PillAnnouncementStoreApi } from '@/lib/view/sync-pill-announcements';

import { BatteryAskDialog, type BatteryAskProblem } from './battery-ask-dialog';

/**
 * **LA BATTERIE DE MES PROCHES ET DE MES SANGS, REÇUE SUR CET ONGLET** (#14147) — l'hôte s'accroche à la socket
 * vivante (et à chacune des suivantes), rattrape à chaque accroche, et confie chaque annonce servie à la pastille
 * de synchronisation, nommée par la liste des conversations déjà en cache. Il ne peint rien : les avatars, l'en-tête
 * et les fiches lisent le cache (`use-battery.ts`).
 *
 * Le web REÇOIT, il n'émet pas de relevé : `battery:pull-requested` ne vise que le téléphone de l'émetteur, et cet
 * onglet n'écoute pas l'événement.
 *
 * « Tu as la charge ? » (spec 2026-12-06 § 2) : `battery:asked` — ou sa notification, arrivée onglet ouvert ou
 * touchée dans la cloche ou dans la barre de notifications, onglet fermé — ouvre la modale Oui / Non ; `battery:ask-answered` range le niveau du destinataire sur son
 * avatar et l'annonce à la pastille.
 */

const viewerIdOf = (): string | null => resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }).id ?? null;

const snapshotOf = (): Promise<ApiResult<readonly BatteryReaderState[]>> => loadBatterySnapshot(relationStates.deps);
const watchStates = relationStates.watch('battery');

export function announceBattery({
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
  readonly announcement: BatteryAnnouncement;
  readonly now: number;
}): Promise<void> {
  return loadBatteryCatalog(language).then(
    () => {
      const person = knownPersonByIdInConversations(client, userId);
      const name = person === null ? null : (person.displayName ?? person.username);
      const charging = batteryStateOf(client, userId, now)?.charging ?? (announcement.kind === 'charging' || announcement.kind === 'recharged');
      announceBatteryOnPill({
        store,
        userId,
        text: batteryAnnouncementText(language, { name, announcement }),
        kind: announcement.kind,
        level: announcement.level,
        charging,
        now,
      });
    },
    () => undefined,
  );
}

export function announceBatteryAnswer({
  client,
  store,
  language,
  answered,
  now,
}: {
  readonly client: QueryClient;
  readonly store: PillAnnouncementStoreApi;
  readonly language: InterfaceLanguage;
  readonly answered: BatteryAskAnsweredEventData;
  readonly now: number;
}): Promise<void> {
  return loadBatteryCatalog(language).then(
    () => {
      const person = knownPersonByIdInConversations(client, answered.userId);
      const name = person === null ? translateBattery(language, 'battery.someone') : (person.displayName ?? person.username);
      const level = String(answered.battery.level);
      announceBatteryAnswerOnPill({
        store,
        userId: answered.userId,
        text: translateBattery(language, answered.answer === 'yes' ? 'battery.answered.yes' : 'battery.answered.no', { name, level }),
        answer: answered.answer,
        level: answered.battery.level,
        charging: answered.battery.charging,
        now,
      });
    },
    () => undefined,
  );
}

/** Une demande qui n'existe plus le dit le temps de le lire, puis la modale se retire. */
const GONE_CLOSE_MS = 2_500;

const PROBLEM_OF: Readonly<Record<Exclude<BatteryAnswerOutcome, 'answered'>, BatteryAskProblem>> = {
  gone: 'battery.ask.gone',
  offline: 'battery.ask.answerOffline',
  failed: 'battery.ask.answerFailed',
};

/** La modale de la demande ouverte : Oui / Non envoient mon niveau une fois ; fermer n'envoie rien. */
function BatteryAskLayer({
  asks,
  language,
  deps,
  socket,
  batteryNav,
  goneCloseMs,
}: {
  readonly asks: BatteryAskStoreApi;
  readonly language: InterfaceLanguage;
  readonly deps: BatteryDeps;
  readonly socket: { readonly current: SocketClient | null };
  readonly batteryNav: BatteryNavigator | undefined;
  readonly goneCloseMs: number;
}) {
  const pending = useStore(asks, (state) => state.pending);
  const ready = useBatteryCatalog(language, pending !== null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<BatteryAskProblem | null>(null);
  const pendingId = pending?.askId;
  useEffect(() => {
    setBusy(false);
    setProblem(null);
  }, [pendingId]);
  useEffect(() => {
    if (problem !== 'battery.ask.gone' || pendingId === undefined) return undefined;
    const timer = setTimeout(() => closeBatteryAsk(asks, pendingId), goneCloseMs);
    return () => clearTimeout(timer);
  }, [problem, pendingId, asks, goneCloseMs]);
  if (pending === null || !ready) return null;
  const answer = async (choice: BatteryAskAnswer): Promise<void> => {
    setBusy(true);
    setProblem(null);
    const report = await readOwnBattery(batteryNav);
    const outcome = report === null ? 'failed' : await answerBatteryCharge({ deps, socket: socket.current, askId: pending.askId, answer: choice, report });
    setBusy(false);
    if (outcome === 'answered') return closeBatteryAsk(asks, pending.askId);
    setProblem(PROBLEM_OF[outcome]);
  };
  return (
    <BatteryAskDialog
      key={pending.askId}
      ask={pending}
      language={language}
      canAnswer={canReportBattery(batteryNav)}
      busy={busy}
      problem={problem}
      onAnswer={(choice) => void answer(choice)}
      onClose={() => closeBatteryAsk(asks, pending.askId)}
    />
  );
}

export function BatteryHost({
  client = appQueryClient,
  store = pillAnnouncementStore,
  watch = watchStates,
  snapshot = snapshotOf,
  language = currentInterfaceLanguage,
  asks = batteryAskStore,
  deps = apiDeps,
  batteryNav = globalThis.navigator as BatteryNavigator | undefined,
  intents = listenBatteryAskIntentsInBrowser,
  viewerId = viewerIdOf,
  goneCloseMs = GONE_CLOSE_MS,
}: {
  readonly client?: QueryClient;
  readonly store?: PillAnnouncementStoreApi;
  readonly watch?: WatchRealtime;
  readonly snapshot?: () => Promise<ApiResult<readonly BatteryReaderState[]>>;
  readonly language?: () => InterfaceLanguage;
  readonly asks?: BatteryAskStoreApi;
  readonly deps?: BatteryDeps;
  readonly batteryNav?: BatteryNavigator;
  /** Les touchers de `device_battery_ask` remis par le worker (onglet neuf ou ouvert). */
  readonly intents?: (open: (intent: BatteryAskIntent) => void) => () => void;
  readonly viewerId?: () => string | null;
  readonly goneCloseMs?: number;
}) {
  const socket = useRef<SocketClient | null>(null);
  useEffect(
    () =>
      watch((live) => {
        socket.current = live;
        const unbindLive = bindBatteryLive({
          socket: live,
          client,
          viewerId,
          snapshot,
          announce: (userId, announcement) => void announceBattery({ client, store, language: language(), userId, announcement, now: Date.now() }),
        });
        const unbindAsk = bindBatteryAskLive({
          socket: live,
          client,
          store: asks,
          onAnswered: (answered) => void announceBatteryAnswer({ client, store, language: language(), answered, now: Date.now() }),
        });
        return () => {
          if (socket.current === live) socket.current = null;
          unbindLive();
          unbindAsk();
        };
      }),
    [watch, client, store, snapshot, language, asks, viewerId],
  );
  useEffect(
    () =>
      intents((intent) => {
        if (intent.recipientUserId !== null && intent.recipientUserId !== viewerId()) return;
        openBatteryAsk(asks, batteryAskOfIntent(intent, knownPersonByIdInConversations(client, intent.askerId), new Date()));
      }),
    [intents, asks, client, viewerId],
  );
  useEffect(() => handBatteryAnnouncer((notification) => void announceBatteryNotification(notification, { store })), [store]);
  useEffect(
    () =>
      handBatteryAskOpener((notification) => {
        const asked = batteryAskOfNotification(notification);
        if (asked !== null) openBatteryAsk(asks, asked);
      }),
    [asks],
  );
  return <BatteryAskLayer asks={asks} language={language()} deps={deps} socket={socket} batteryNav={batteryNav} goneCloseMs={goneCloseMs} />;
}
