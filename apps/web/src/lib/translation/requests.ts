import type { QueryClient } from '@tanstack/react-query';

import * as translationRequestsEndpoints from '@meeshy/shared/api/endpoints/translation-requests';
import type { TranslationFailureCode, TranslationTarget } from '@meeshy/shared/types/translation-request';
import { isTranslationRequestSettled } from '@meeshy/shared/utils/translation-request';
import {
  isTranslationEndToAnnounce,
  isTranslationRequestToSend,
  translationEntryKey,
  translationFailureOfServerCode,
  type TranslationEntries,
  type TranslationEntry,
  type TranslationPlace,
} from '@meeshy/shared/utils/translation-request-ledger';

import { ApiError, unwrap } from '../api/client';
import type { HttpTransport } from '../api/http';
import { mediaHubConversationKey } from '../api/media-hub-cache';
import { findCachedThreadMessage, messagesQueryKey } from '../api/messages';
import { askThreadLanguage, currentThreadLanguages, rereadUncoveredWindows } from '../api/thread-languages';

import { decodeTranslationRequest } from './decode-request';
import { holdsTranslation } from './delivered-in-thread';
import { createTranslationPost } from './request-post';
import type { TranslationRequestStore } from './request-store';

/**
 * DEMANDER, SUIVRE ET RETROUVER UNE TRADUCTION (#26314). La demande est posée
 * tout de suite sur l'appareil, puis confiée au serveur ; ce qu'il en dit arrive
 * par la réponse, par le socket, ou à la relecture au retour dans l'app.
 */
/** Trop de demandes à la fois (#26658) : le serveur n'a rien dit de celle-ci. */
const isThrottled = (error: unknown): boolean => error instanceof ApiError && error.status === 429;

/** `null` : le serveur n'a pas répondu, la demande repartira. */
export function translationFailureOf(error: unknown): TranslationFailureCode | null {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 0 || isThrottled(error)) return null;
  return translationFailureOfServerCode(error.code);
}

/** Au-delà, l'appareil n'a pas su traduire : la demande passe à Meeshy. */
export const DEVICE_SILENCE_MS = 45_000;

/** La passerelle compte ces demandes à la minute ; iOS attend autant (`TranslationRequestCenter.throttleWindow`). */
const THROTTLE_WINDOW_MS = 60_000;

/** Le texte et la fin de la demande voyagent par deux événements, à peu d'écart : la relecture du fil laisse au premier le temps d'arriver. */
const TEXT_GRACE_MS = 1_500;

export type TranslationRequestDeps = {
  readonly requests: TranslationRequestStore;
  readonly transport: HttpTransport;
  readonly queryClient: QueryClient;
  /** Dit la fin d'une demande, une fois. */
  readonly announce: (entry: TranslationEntry) => void;
  /** Relit la publication dont la traduction vient d'aboutir. */
  readonly refreshPublication?: (entry: TranslationEntry) => Promise<void>;
  readonly now?: () => number;
  readonly afterTextGrace?: (run: () => void) => void;
  readonly afterThrottle?: (run: () => void, delayMs: number) => void;
};

export function createTranslationRequests({
  requests,
  transport,
  queryClient,
  announce,
  refreshPublication,
  now = Date.now,
  afterTextGrace = (run) => void setTimeout(run, TEXT_GRACE_MS),
  afterThrottle = (run, delayMs) => void setTimeout(run, delayMs),
}: TranslationRequestDeps) {
  const { store } = requests;
  const askGateway = createTranslationPost({ transport, identity: () => store.getState().identity });
  /** Le compte dont on a lu ce que le serveur tient, demandes d'un autre appareil comprises. */
  let readFor: string | null = null;
  /** Des demandes freinées attendent la minute suivante, toutes ensemble. */
  let isHeldBack = false;
  /** Les envois sans réponse encore. L'heure du frein et un retour dans l'app tombent ensemble dès que l'arrière-plan a gelé les minuteurs. */
  let inFlight: ReadonlyMap<string, Promise<void>> = new Map();

  const awaitsServer = (): boolean =>
    Object.values(store.getState().entries).some(({ request }) => request.engine === 'meeshy' && !isTranslationRequestSettled(request.state));

  /**
   * La page du fil ne se relit que si le cache ne tient pas ce que la demande a
   * produit (#26651). Une fin apprise par le socket laisse un instant au texte ;
   * une demande déjà prête à la réponse n'en enverra aucun : relue tout de suite.
   */
  const rereadThread = ({ request, place }: TranslationEntry, isLive: boolean): void => {
    if (place?.kind !== 'message') return;
    const held = () => findCachedThreadMessage(queryClient, place.conversationId, place.messageId);
    const reread = (): void => {
      const message = held();
      if (message !== undefined && holdsTranslation(message, request)) return;
      void queryClient.invalidateQueries({ queryKey: messagesQueryKey(place.conversationId) });
      void queryClient.invalidateQueries({ queryKey: mediaHubConversationKey(place.conversationId) });
    };
    if (isLive && held() !== undefined) afterTextGrace(reread);
    else reread();
  };

  /**
   * Le fil ne porte que les langues qu'on lui demande (#26651) : celle-ci en est désormais, même si l'app s'est rechargée
   * depuis le geste. Pas pour ce que l'appareil a traduit : dans une conversation chiffrée de bout en bout, la passerelle
   * n'apprend pas la langue voulue. Ailleurs, où elle lit déjà le message, le geste la lui a dite (`use-thread-translation.ts`).
   */
  const keepReadIn = ({ request, place }: TranslationEntry): void => {
    if (place?.kind === 'message' && request.engine === 'meeshy') askThreadLanguage(place.conversationId, request.targetLanguage);
  };

  /**
   * AVANT DE DIRE UN ÉCHEC, REGARDER — demande refusée, ou passerelle d'avant `POST /translation-requests` (404, #9223) : la
   * version peut exister en base sans avoir été jointe. Les fenêtres lues sans cette langue se relisent, une fois.
   */
  const isFoundInThread = async (entry: TranslationEntry): Promise<boolean> => {
    const { request, place } = entry;
    if (place?.kind !== 'message') return false;
    keepReadIn(entry);
    await rereadUncoveredWindows(queryClient, currentThreadLanguages, place.conversationId);
    const message = findCachedThreadMessage(queryClient, place.conversationId, place.messageId);
    return message !== undefined && holdsTranslation(message, request);
  };

  /** Un échec appris du serveur ou du silence. Si la version est là, la demande a abouti ; redemandée entre-temps, elle n'a plus rien à dire. */
  const concludeFailure = async (key: string, entry: TranslationEntry): Promise<void> => {
    const { target, targetLanguage, engine } = entry.request;
    const isFound = await isFoundInThread(entry);
    if (store.getState().entries[key]?.request !== entry.request) return;
    if (!isFound) {
      announce(entry);
      return;
    }
    requests.begin({ target, language: targetLanguage, place: entry.place, engine, mayReachServer: false, now: now() });
    requests.settle(key, { state: 'ready' }, now());
    conclude(key);
  };

  /** `isReread` : le fil vient d'être relu pour cette demande, l'échec est certain. */
  const conclude = (key: string, { isLive = false, isReread = false }: { readonly isLive?: boolean; readonly isReread?: boolean } = {}): void => {
    const entry = store.getState().entries[key];
    if (entry === undefined || !isTranslationEndToAnnounce(entry)) return;
    requests.markAnnounced(key);
    if (entry.request.state === 'failed' && !isReread) {
      void concludeFailure(key, entry);
      return;
    }
    announce(entry);
    if (entry.request.state === 'failed') return;
    keepReadIn(entry);
    rereadThread(entry, isLive);
    if (entry.place?.kind === 'post') void refreshPublication?.(entry);
  };

  const learn = (raw: unknown, isLive: boolean): void => {
    const served = decodeTranslationRequest(raw);
    if (served === null) return;
    requests.receive(served);
    conclude(translationEntryKey(served.target, served.targetLanguage), { isLive });
  };

  /**
   * Un frein n'a pas d'autre déclencheur que le temps : ni le réseau ni l'app ne sont partis (#26658). Une seule attente à la
   * fois ; une demande restée sans réponse trop longtemps finit par se dire échouée.
   */
  const resendAfterThrottle = (): void => {
    if (isHeldBack) return;
    isHeldBack = true;
    afterThrottle(() => {
      isHeldBack = false;
      void sendUnsent(store.getState().entries).then(expire);
    }, THROTTLE_WINDOW_MS);
  };

  const post = async (target: TranslationTarget, language: string): Promise<void> => {
    const key = translationEntryKey(target, language);
    const { identity } = store.getState();
    const isSameAccount = () => store.getState().identity === identity;
    try {
      const served = unwrap(await askGateway(target, language));
      if (isSameAccount()) learn(served, false);
    } catch (error) {
      if (!isSameAccount()) return;
      if (isThrottled(error)) resendAfterThrottle();
      const failure = translationFailureOf(error);
      const entry = store.getState().entries[key];
      if (failure === null || entry === undefined) return;
      const isFound = await isFoundInThread(entry);
      if (!isSameAccount()) return;
      requests.settle(key, isFound ? { state: 'ready' } : { state: 'failed', failure }, now());
      conclude(key, { isReread: true });
    }
  };

  const send = (target: TranslationTarget, language: string): Promise<void> => {
    const key = translationEntryKey(target, language);
    const sent = post(target, language).finally(() => {
      if (inFlight.get(key) === sent) inFlight = new Map([...inFlight].filter(([known]) => known !== key));
    });
    inFlight = new Map([...inFlight, [key, sent]]);
    return sent;
  };

  /** Un envoi en chemin se laisse finir : il ne se double pas, et ne se refait que s'il s'est perdu. */
  const resend = async (key: string, { request }: TranslationEntry): Promise<void> => {
    if (inFlight.has(key)) {
      while (inFlight.has(key)) await inFlight.get(key);
      const entry = store.getState().entries[key];
      if (isHeldBack || entry === undefined || !isTranslationRequestToSend(entry)) return;
    }
    await send(request.target, request.targetLanguage);
  };

  /** Ce qui n'est jamais parti repart. */
  const sendUnsent = async (entries: TranslationEntries): Promise<void> => {
    await Promise.all(Object.entries(entries).filter(([, entry]) => isTranslationRequestToSend(entry)).map(([key, entry]) => resend(key, entry)));
  };

  /** L'app a pu se fermer pendant le calcul : la relecture passe par ici autant que le délai. */
  const relaySilentDevice = (key: string): void => {
    const entry = store.getState().entries[key];
    if (entry === undefined || entry.request.engine !== 'device' || isTranslationRequestSettled(entry.request.state)) return;
    if (now() - Date.parse(entry.request.requestedAt) < DEVICE_SILENCE_MS) return;
    const { target, targetLanguage } = entry.request;
    if (!entry.isUnsent) {
      requests.settle(key, { state: 'failed', failure: 'unavailable' }, now());
      conclude(key);
      return;
    }
    requests.begin({ target, language: targetLanguage, place: entry.place, engine: 'meeshy', mayReachServer: true, now: now() });
    void send(target, targetLanguage);
  };

  const expire = (): void => {
    requests.expire(now());
    Object.keys(store.getState().entries).forEach((key) => conclude(key));
  };

  return {
    /** Confie la demande à Meeshy ; redemander la même chose ne lance rien de plus. */
    request: (input: { readonly target: TranslationTarget; readonly language: string; readonly place: TranslationPlace | null }): void => {
      const known = store.getState().entries[translationEntryKey(input.target, input.language)];
      if (known !== undefined && !isTranslationRequestSettled(known.request.state)) return;
      requests.begin({ ...input, engine: 'meeshy', mayReachServer: true, now: now() });
      void send(input.target, input.language);
    },
    /** L'appareil s'en charge. Sans réponse de sa part, Meeshy prend le relais si le contenu a le droit d'y aller. */
    followDevice: (input: { readonly target: TranslationTarget; readonly language: string; readonly place: TranslationPlace | null; readonly mayLeaveDevice: boolean }): void => {
      const { mayLeaveDevice, ...asked } = input;
      requests.begin({ ...asked, engine: 'device', mayReachServer: mayLeaveDevice, now: now() });
      setTimeout(() => relaySilentDevice(translationEntryKey(input.target, input.language)), DEVICE_SILENCE_MS);
    },
    /** L'appareil a rendu ce texte. */
    deviceDelivered: (messageId: string, language: string): void => {
      const key = translationEntryKey({ kind: 'message', id: messageId }, language);
      requests.settle(key, { state: 'ready' }, now());
      conclude(key);
    },
    /** `translation-request:updated`. */
    receive: (raw: unknown): void => learn(raw, true),
    /**
     * Au retour du réseau ou de l'app : ce qui n'est jamais parti repart, puis on relit ce que le serveur sait — une fois par
     * compte, ensuite seulement si une demande est en cours (#26647) : une fin arrive d'elle-même par `translation-request:updated`.
     */
    sync: async (): Promise<void> => {
      const { identity, entries } = store.getState();
      if (identity === null) return;
      Object.keys(entries).forEach(relaySilentDevice);
      await sendUnsent(entries);
      try {
        if (readFor === identity && !awaitsServer()) return;
        const served = unwrap(await transport.request<readonly unknown[]>({ method: 'GET', path: translationRequestsEndpoints.root }));
        if (store.getState().identity !== identity) return;
        readFor = identity;
        if (Array.isArray(served)) served.forEach((raw) => learn(raw, false));
      } catch {
        return;
      } finally {
        if (store.getState().identity === identity) expire();
      }
    },
    expire,
  };
}

export type TranslationRequestsApi = ReturnType<typeof createTranslationRequests>;
