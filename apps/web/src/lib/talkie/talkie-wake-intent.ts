import { TALKIE_CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/talkie-event-names';
import { TALKIE_JOIN_WINDOW_MS, TALKIE_MAX_DURATION_MS, TALKIE_MAX_TOTAL_BYTES } from '@meeshy/shared/types/talkie-constants';

import { apiConfig } from '@/lib/api/config';
import type { SocketClient } from '@/lib/net/socket';

import type { TalkieSink } from './talkie-player';

/**
 * **LE TALKIE QUI A RÉVEILLÉ CE NAVIGATEUR** (#17141, #17144) — un Proche a
 * parlé pendant que l'onglet était fermé ou endormi. Le service worker
 * (`public/sw-push-talkie.js`) a posé « X vous parle » ; le toucher (ou « Écouter »)
 * remet ici une INTENTION, par deux portes : l'adresse d'un onglet NEUF
 * (`?talkie=<id>` SEULEMENT, retirée aussitôt), ou le message qu'un onglet DÉJÀ
 * OUVERT reçoit du worker.
 *
 * **Jamais d'audio par l'adresse de la page** : un lien forgé ferait jouer une
 * fausse voix d'urgence et partir une requête arbitraire. L'audio n'arrive que
 * par le message du worker, et seulement s'il vient de la PASSERELLE configurée
 * (même origine que `apiConfig.base`), téléchargé sous un plafond d'octets.
 *
 * L'intention se consomme dès qu'une socket vivante existe :
 * - avec l'audio porté par le push (« Écouter »), le lecteur du talkie EXISTANT
 *   ({@link TalkieSink}) le joue — aucun nouveau lecteur ;
 * - sinon, `talkie:join { talkieId }` : la passerelle rejoue la prise de parole
 *   dans l'ordre, et l'hôte du talkie reçu la fait sortir.
 *
 * Elle expire avec la fenêtre de rattrapage : une prise de parole finie depuis
 * plus longtemps ne se rejoue plus.
 */

/** JUMEAUX de `TALKIE_PARAM` et `TALKIE_WAKE_MESSAGE` dans `public/sw-push-talkie.js`. */
export const TALKIE_PARAM = 'talkie';
export const TALKIE_WAKE_MESSAGE = 'TALKIE_WAKE';
/** Le nom client → serveur du rattrapage (contrat de #17142). */
export const TALKIE_JOIN_EVENT = TALKIE_CLIENT_EVENTS.TALKIE_JOIN;
/** 15 s de prise de parole + 60 s de rattrapage servi. */
export const TALKIE_WAKE_TTL_MS = TALKIE_MAX_DURATION_MS + TALKIE_JOIN_WINDOW_MS;

const OBJECT_ID = /^[0-9a-f]{24}$/i;

export type TalkieWakeIntent = { readonly talkieId: string; readonly audioUrl: string | null };

const talkieIdOf = (value: unknown): string | null => (typeof value === 'string' && OBJECT_ID.test(value.trim()) ? value.trim() : null);

/** L'origine de la passerelle configurée : `apiConfig.base`, ou celle de la page quand l'API est servie à côté. */
export function gatewayOrigin(base: string = apiConfig.base, page: string = globalThis.location?.origin ?? 'https://meeshy.me'): string {
  try {
    return new URL(base === '' ? page : base, page).origin;
  } catch {
    return new URL(page).origin;
  }
}

const audioUrlOf = (value: unknown, gateway: string): string | null => {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === gateway ? url.toString() : null;
  } catch {
    return null;
  }
};

/** L'adresse d'un onglet neuf ne porte QUE la prise de parole ; tout autre paramètre est ignoré. */
export function talkieWakeFromSearch(search: string): TalkieWakeIntent | null {
  const talkieId = talkieIdOf(new URLSearchParams(search).get(TALKIE_PARAM));
  return talkieId === null ? null : { talkieId, audioUrl: null };
}

export function talkieWakeFromMessage(message: unknown, gateway: string = gatewayOrigin()): TalkieWakeIntent | null {
  if (message === null || typeof message !== 'object') return null;
  const { type, talkieId, audioUrl } = message as { readonly type?: unknown; readonly talkieId?: unknown; readonly audioUrl?: unknown };
  if (type !== TALKIE_WAKE_MESSAGE) return null;
  const id = talkieIdOf(talkieId);
  return id === null ? null : { talkieId: id, audioUrl: audioUrlOf(audioUrl, gateway) };
}

export type TalkieWakeIntents = {
  remember(intent: TalkieWakeIntent): void;
  /** L'intention encore fraîche, retirée ; `null` sinon. */
  take(): TalkieWakeIntent | null;
  subscribe(listener: () => void): () => void;
};

export function createTalkieWakeIntents({ now = Date.now }: { readonly now?: () => number } = {}): TalkieWakeIntents {
  let pending: { readonly intent: TalkieWakeIntent; readonly until: number } | null = null;
  const listeners = new Set<() => void>();
  return {
    remember: (intent) => {
      pending = { intent, until: now() + TALKIE_WAKE_TTL_MS };
      listeners.forEach((listener) => listener());
    },
    take: () => {
      const current = pending;
      pending = null;
      return current !== null && now() <= current.until ? current.intent : null;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const talkieWakeIntents: TalkieWakeIntents = createTalkieWakeIntents();

export type FetchAudio = (url: string) => Promise<Uint8Array>;

/** Le plafond d'une prise de parole (`TALKIE_MAX_TOTAL_BYTES`) : un corps plus lourd n'est pas une voix de talkie. */
export const TALKIE_AUDIO_MAX_BYTES = TALKIE_MAX_TOTAL_BYTES;

export async function fetchTalkieAudio(url: string, fetchImpl: typeof fetch = fetch): Promise<Uint8Array> {
  const response = await fetchImpl(url, { credentials: 'omit', redirect: 'error' });
  if (!response.ok) throw new Error(`talkie audio ${response.status}`);
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (declared > TALKIE_AUDIO_MAX_BYTES) throw new Error('talkie audio too large');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > TALKIE_AUDIO_MAX_BYTES) throw new Error('talkie audio too large');
  return bytes;
}

const fetchAudio: FetchAudio = (url) => fetchTalkieAudio(url);

/**
 * Consomme les intentions sur la socket vivante. Un audio servi qui ne se
 * charge pas retombe sur le rattrapage par la socket : la voix sort quand même.
 */
export function bindTalkieWake({
  socket,
  sink,
  intents = talkieWakeIntents,
  load = fetchAudio,
}: {
  readonly socket: SocketClient;
  readonly sink: TalkieSink;
  readonly intents?: TalkieWakeIntents;
  readonly load?: FetchAudio;
}): () => void {
  let live = true;
  const join = (talkieId: string): void => {
    if (live) socket.emit(TALKIE_JOIN_EVENT, { talkieId });
  };
  const consume = (): void => {
    const intent = intents.take();
    if (intent === null) return;
    if (intent.audioUrl === null) return join(intent.talkieId);
    void load(intent.audioUrl).then(
      (bytes) => {
        if (!live) return;
        sink.play(intent.talkieId, bytes);
        sink.release(intent.talkieId);
      },
      () => join(intent.talkieId),
    );
  };
  consume();
  const unsubscribe = intents.subscribe(consume);
  return () => {
    live = false;
    unsubscribe();
  };
}

/** L'ENVIRONNEMENT RÉEL — même découpage que `listenCallAnswerIntentsInBrowser`. */
export function listenTalkieWakeIntentsInBrowser(intents: TalkieWakeIntents = talkieWakeIntents): void {
  const fromSearch = talkieWakeFromSearch(window.location.search);
  if (fromSearch !== null) {
    const url = new URL(window.location.href);
    url.searchParams.delete(TALKIE_PARAM);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    intents.remember(fromSearch);
  }
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    const intent = talkieWakeFromMessage(event.data);
    if (intent !== null) intents.remember(intent);
  });
}
