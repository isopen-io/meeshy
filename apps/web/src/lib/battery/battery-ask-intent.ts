import type { BatteryAskedEventData } from '@meeshy/shared/types/battery';

import { NOTIFICATION_CLICKED_MESSAGE } from '@/lib/notifications/tap-navigation';
import type { KnownPerson } from '@/lib/profile/known-people';

/**
 * **« TU AS LA CHARGE ? » TOUCHÉ ONGLET FERMÉ** (spec 2026-12-06 § 2) — le worker ne sait pas lire la batterie, il
 * n'offre donc ni Oui ni Non : toucher la bannière `device_battery_ask` ouvre l'application SUR la modale de cette
 * demande, qui répond avec `navigator.getBattery`. Même découpage que `composer-focus-intent.ts` :
 *
 * - un onglet NEUF reçoit l'adresse du demandeur avec la demande en paramètres (`/u/<id>?charge=<askId>…`),
 *   retirés aussitôt lus pour qu'un rechargement ne rouvre pas une demande ;
 * - un onglet DÉJÀ OUVERT reçoit du worker le message du toucher, et ses `data` disent la même demande.
 *
 * JUMEAUX des paramètres de `public/sw-push-circle-signal.js` (`BATTERY_ASK_PARAMS`).
 */

export const BATTERY_ASK_PUSH_TYPE = 'device_battery_ask';

export const BATTERY_ASK_PARAMS = { askId: 'charge', level: 'niveau', charging: 'secteur', displayName: 'nom', username: 'pseudo' } as const;

export type BatteryAskIntent = {
  readonly askId: string;
  readonly askerId: string;
  readonly level: number | null;
  readonly charging: boolean;
  readonly displayName: string | null;
  readonly username: string | null;
  readonly avatar: string | null;
  /** Le compte que visait le push, quand il le nomme : un autre compte n'ouvre rien ici. */
  readonly recipientUserId: string | null;
};

const ASK_ID = /^[0-9a-f]{32}$/i;
const ASKER_PATH = /^\/u\/([^/?#]+)\/?$/;

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

const levelOf = (value: string | null): number | null => {
  if (value === null || !/^\d{1,3}$/.test(value)) return null;
  const level = Number(value);
  return level <= 100 ? level : null;
};

const decodedSegment = (segment: string): string | null => {
  try {
    return textOf(decodeURIComponent(segment));
  } catch {
    return null;
  }
};

/** L'adresse d'un onglet neuf ouvert par le worker — `null` si elle ne porte pas de demande lisible. */
export function batteryAskIntentOfLocation(pathname: string, search: string): BatteryAskIntent | null {
  const params = new URLSearchParams(search);
  const askId = params.get(BATTERY_ASK_PARAMS.askId);
  const segment = ASKER_PATH.exec(pathname)?.[1];
  const askerId = segment === undefined ? null : decodedSegment(segment);
  if (askId === null || !ASK_ID.test(askId) || askerId === null) return null;
  return {
    askId,
    askerId,
    level: levelOf(params.get(BATTERY_ASK_PARAMS.level)),
    charging: params.get(BATTERY_ASK_PARAMS.charging) === '1',
    displayName: textOf(params.get(BATTERY_ASK_PARAMS.displayName)),
    username: textOf(params.get(BATTERY_ASK_PARAMS.username)),
    avatar: null,
    recipientUserId: null,
  };
}

/** Le message du worker à un onglet déjà ouvert — `null` pour tout autre toucher. */
export function batteryAskIntentOfMessage(message: unknown): BatteryAskIntent | null {
  if (message === null || typeof message !== 'object') return null;
  const { type, data } = message as { readonly type?: unknown; readonly data?: unknown };
  if (type !== NOTIFICATION_CLICKED_MESSAGE || data === null || typeof data !== 'object') return null;
  const wire = data as Readonly<Record<string, unknown>>;
  const askId = textOf(wire.askId);
  const askerId = textOf(wire.userId);
  if (wire.type !== BATTERY_ASK_PUSH_TYPE || askId === null || !ASK_ID.test(askId) || askerId === null) return null;
  return {
    askId,
    askerId,
    level: levelOf(textOf(wire.askerLevel)),
    charging: wire.askerCharging === 'true',
    displayName: textOf(wire.senderDisplayName),
    username: textOf(wire.senderUsername),
    avatar: textOf(wire.senderAvatar),
    recipientUserId: textOf(wire.recipientUserId),
  };
}

/**
 * La demande que la modale ouvre. Le nom et la photo viennent du toucher quand le worker les avait, sinon de la
 * personne déjà connue de cet onglet ; le niveau joint est daté de l'ouverture (le push ne porte pas sa mesure).
 */
export function batteryAskOfIntent(intent: BatteryAskIntent, known: KnownPerson | null, now: Date): BatteryAskedEventData {
  const at = now.toISOString();
  return {
    askId: intent.askId,
    askedAt: at,
    asker: {
      id: intent.askerId,
      username: intent.username ?? known?.username ?? '',
      displayName: intent.displayName ?? known?.displayName ?? null,
      avatar: intent.avatar ?? known?.avatar ?? null,
    },
    askerBattery: intent.level === null ? null : { level: intent.level, charging: intent.charging, measuredAt: at },
  };
}

type MessageContainer = {
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
};

export type BatteryAskIntentEnvironment = {
  readonly pathname: string;
  readonly search: string;
  /** Retire les paramètres de la demande de l'adresse, sans entrée d'historique. */
  readonly forgetParams: () => void;
  readonly container: MessageContainer | undefined;
  readonly open: (intent: BatteryAskIntent) => void;
};

export function listenBatteryAskIntents(env: BatteryAskIntentEnvironment): () => void {
  const fromLocation = batteryAskIntentOfLocation(env.pathname, env.search);
  if (fromLocation !== null) {
    env.forgetParams();
    env.open(fromLocation);
  }
  const onMessage = (event: { data: unknown }): void => {
    const intent = batteryAskIntentOfMessage(event.data);
    if (intent !== null) env.open(intent);
  };
  env.container?.addEventListener('message', onMessage);
  return () => env.container?.removeEventListener('message', onMessage);
}

/** L'adresse courante privée des paramètres de la demande. */
export function withoutBatteryAskParams(href: string): string {
  const url = new URL(href);
  Object.values(BATTERY_ASK_PARAMS).forEach((name) => url.searchParams.delete(name));
  return url.pathname + url.search + url.hash;
}

/** L'ENVIRONNEMENT RÉEL — l'adresse de cet onglet et le canal du worker. */
export function listenBatteryAskIntentsInBrowser(open: (intent: BatteryAskIntent) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  return listenBatteryAskIntents({
    pathname: window.location.pathname,
    search: window.location.search,
    forgetParams: () => {
      void import('@/lib/router').then(({ navigate }) => navigate(withoutBatteryAskParams(window.location.href), true));
    },
    container: 'serviceWorker' in navigator ? (navigator.serviceWorker as unknown as MessageContainer) : undefined,
    open,
  });
}
