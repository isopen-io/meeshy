import type { QueryClient } from '@tanstack/react-query';
import { createStore } from 'zustand/vanilla';

import { BATTERY_CONFIG } from '@meeshy/shared/types/battery-constants';
import type { BatteryAskAnsweredEventData, BatteryAskedEventData, BatteryServedPhase } from '@meeshy/shared/types/battery';
import { BATTERY_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/battery-event-names';

import { decodeBatteryAskAnswered, decodeBatteryAsked } from '@/lib/api/battery-ask';
import type { SocketClient } from '@/lib/net/socket';
import type { NotificationRecord } from '@/lib/notifications/record';

import { receiveBatteryState } from './battery-live';

/**
 * **« TU AS LA CHARGE ? », REÇU SUR CET ONGLET** (spec 2026-12-06 § 2).
 *
 * - `battery:asked` (ou la notification `device_battery_ask`, onglet ouvert ou touchée dans la cloche) pose LA
 *   demande à laquelle répondre : une seule modale, la plus récente remplace l'autre ; la même demande reçue par
 *   les deux portes ne s'ouvre qu'une fois.
 * - `battery:ask-answered` range le niveau du destinataire dans le MÊME cache que la batterie servie : son avatar le
 *   porte aussitôt, partout, jusqu'à un état plus frais ou trente minutes après son relevé — un rattrapage ne l'efface
 *   pas ; l'hôte en fait une annonce de la pastille.
 */

export type BatteryAskState = { readonly pending: BatteryAskedEventData | null };

export const createBatteryAskStore = () => createStore<BatteryAskState>(() => ({ pending: null }));

export type BatteryAskStoreApi = ReturnType<typeof createBatteryAskStore>;

export const batteryAskStore: BatteryAskStoreApi = createBatteryAskStore();

/** Une demande neuve s'ouvre ; la MÊME (même `askId`) déjà ouverte ne se rouvre pas. */
export function openBatteryAsk(store: BatteryAskStoreApi, asked: BatteryAskedEventData): void {
  if (store.getState().pending?.askId === asked.askId) return;
  store.setState({ pending: asked });
}

/** Répondue, fermée ou partie : la modale se retire — seulement si c'est encore elle. */
export function closeBatteryAsk(store: BatteryAskStoreApi, askId: string): void {
  if (store.getState().pending?.askId === askId) store.setState({ pending: null });
}

/** La notification `device_battery_ask` dit la même demande : `askId`, le demandeur, et son niveau joint. */
export function batteryAskOfNotification(notification: NotificationRecord): BatteryAskedEventData | null {
  const askId = notification.metadata.askId;
  const actor = notification.actor;
  if (askId === undefined || !/^[0-9a-f]{32}$/i.test(askId) || actor === null) return null;
  const level = notification.metadata.level;
  const charging = notification.metadata.charging;
  return {
    askId,
    askedAt: notification.state.createdAt,
    asker: { id: actor.id, username: actor.username, displayName: actor.displayName, avatar: actor.avatar },
    askerBattery:
      level !== undefined && Number.isInteger(level) && level >= 0 && level <= 100
        ? { level, charging: charging === true, measuredAt: notification.state.createdAt }
        : null,
  };
}

/**
 * La phase sous laquelle un NIVEAU D'UN INSTANT (une réponse, le niveau joint à une demande) se range : le niveau d'un instant, pas un épisode — en charge, critique sous
 * le seuil, sinon `low`, que la teinte dit « suffisante » au-dessus de la clôture d'épisode (`batteryToneOf`).
 */
export const batteryPhaseOfReading = ({ level, charging }: { readonly level: number; readonly charging: boolean }): BatteryServedPhase => {
  if (charging) return 'charging';
  return level <= BATTERY_CONFIG.criticalThreshold ? 'critical' : 'low';
};

export function receiveBatteryAnswer(client: QueryClient, answered: BatteryAskAnsweredEventData, now: number): void {
  receiveBatteryState(
    client,
    { userId: answered.userId, phase: batteryPhaseOfReading(answered.battery), level: answered.battery.level, charging: answered.battery.charging, lowPower: false, measuredAt: answered.battery.measuredAt },
    now,
    { answered: true },
  );
}

export function bindBatteryAskLive({
  socket,
  client,
  store = batteryAskStore,
  now = Date.now,
  onAnswered,
}: {
  readonly socket: SocketClient;
  readonly client: QueryClient;
  readonly store?: BatteryAskStoreApi;
  readonly now?: () => number;
  /** La réponse rangée : l'hôte l'annonce (« Ada a de la charge · batterie à 64 % »). */
  readonly onAnswered: (answered: BatteryAskAnsweredEventData) => void;
}): () => void {
  const onAsked = (payload: unknown): void => {
    const asked = decodeBatteryAsked(payload);
    if (asked !== null) openBatteryAsk(store, asked);
  };
  const onAskAnswered = (payload: unknown): void => {
    const answered = decodeBatteryAskAnswered(payload);
    if (answered === null) return;
    receiveBatteryAnswer(client, answered, now());
    onAnswered(answered);
  };
  socket.on(BATTERY_SERVER_EVENTS.BATTERY_ASKED, onAsked);
  socket.on(BATTERY_SERVER_EVENTS.BATTERY_ASK_ANSWERED, onAskAnswered);
  return () => {
    socket.off(BATTERY_SERVER_EVENTS.BATTERY_ASKED, onAsked);
    socket.off(BATTERY_SERVER_EVENTS.BATTERY_ASK_ANSWERED, onAskAnswered);
  };
}
