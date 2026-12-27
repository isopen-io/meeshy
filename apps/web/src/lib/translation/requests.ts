import type { QueryClient } from '@tanstack/react-query';

import * as translationRequestsEndpoints from '@meeshy/shared/api/endpoints/translation-requests';
import type { TranslationFailureCode, TranslationRequest, TranslationTarget } from '@meeshy/shared/types/translation-request';
import { isTranslationRequestSettled } from '@meeshy/shared/utils/translation-request';

import { ApiError, unwrap } from '../api/client';
import type { HttpTransport } from '../api/http';
import { messagesQueryKey } from '../api/messages';

import { decodeTranslationRequest } from './decode-request';
import { translationEntryKey, type TranslationEntry, type TranslationPlace, type TranslationRequestStore } from './request-store';

/**
 * DEMANDER, SUIVRE ET RETROUVER UNE TRADUCTION (#26314). La demande est posée
 * tout de suite sur l'appareil, puis confiée au serveur ; ce qu'il en dit arrive
 * par la réponse, par le socket, ou à la relecture au retour dans l'app.
 */
const FAILURES: Readonly<Record<string, TranslationFailureCode>> = {
  TRANSLATION_GONE: 'content-gone',
  TRANSLATION_PROTECTED: 'not-allowed',
  TRANSLATION_ENCRYPTED: 'not-allowed',
  TRANSLATION_REQUESTER_CONSENT_REQUIRED: 'consent-required',
  TRANSLATION_NOTHING_TO_TRANSLATE: 'unsupported-pair',
  TRANSLATION_UNSUPPORTED_TARGET: 'unsupported-pair',
  TRANSLATION_UNSUPPORTED_PAIR: 'unsupported-pair',
};

/** `null` : le serveur n'a pas répondu, la demande repartira. */
export function translationFailureOf(error: unknown): TranslationFailureCode | null {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 0) return null;
  return FAILURES[error.code ?? ''] ?? 'unavailable';
}

/** Au-delà, l'appareil n'a pas su traduire : la demande passe à Meeshy. */
export const DEVICE_SILENCE_MS = 45_000;

export type TranslationRequestDeps = {
  readonly requests: TranslationRequestStore;
  readonly transport: HttpTransport;
  readonly queryClient: QueryClient;
  /** Dit la fin d'une demande, une fois. */
  readonly announce: (entry: TranslationEntry) => void;
  /** Relit la publication dont la traduction vient d'aboutir. */
  readonly refreshPublication?: (entry: TranslationEntry) => Promise<void>;
  readonly now?: () => number;
};

export function createTranslationRequests({ requests, transport, queryClient, announce, refreshPublication, now = Date.now }: TranslationRequestDeps) {
  const { store } = requests;
  /** Le compte dont on a lu ce que le serveur tient, demandes d'un autre appareil comprises. */
  let readFor: string | null = null;

  const awaitsServer = (): boolean =>
    Object.values(store.getState().entries).some(({ request }) => request.engine === 'meeshy' && !isTranslationRequestSettled(request.state));

  const conclude = (key: string): void => {
    const entry = store.getState().entries[key];
    if (entry === undefined || !isTranslationRequestSettled(entry.request.state) || entry.isAnnounced) return;
    requests.markAnnounced(key);
    announce(entry);
    /* Le texte arrive d'ordinaire par son propre événement ; un fil rouvert ou un événement manqué le relit. */
    if (entry.request.state === 'failed') return;
    if (entry.place?.kind === 'message') void queryClient.invalidateQueries({ queryKey: messagesQueryKey(entry.place.conversationId) });
    if (entry.place?.kind === 'post') void refreshPublication?.(entry);
  };

  const receive = (raw: unknown): void => {
    const served = decodeTranslationRequest(raw);
    if (served === null) return;
    const entry = requests.receive(served);
    conclude(translationEntryKey(entry.request.target, entry.request.targetLanguage));
  };

  const send = async (target: TranslationTarget, language: string): Promise<void> => {
    const key = translationEntryKey(target, language);
    const { identity } = store.getState();
    const isSameAccount = () => store.getState().identity === identity;
    try {
      const served = unwrap(await transport.request<TranslationRequest>({ method: 'POST', path: translationRequestsEndpoints.root, body: { target, targetLanguage: language } }));
      if (isSameAccount()) receive(served);
    } catch (error) {
      const failure = translationFailureOf(error);
      if (failure === null || !isSameAccount()) return;
      requests.settle(key, { state: 'failed', failure }, now());
      conclude(key);
    }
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
    Object.keys(store.getState().entries).forEach(conclude);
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
    receive,
    /**
     * Au retour du réseau ou de l'app : ce qui n'est jamais parti repart, puis on relit ce que le serveur sait — une fois par
     * compte, ensuite seulement si une demande est en cours (#26647) : une fin arrive d'elle-même par `translation-request:updated`.
     */
    sync: async (): Promise<void> => {
      const { identity, entries } = store.getState();
      if (identity === null) return;
      Object.keys(entries).forEach(relaySilentDevice);
      await Promise.all(Object.values(entries).filter((entry) => entry.isUnsent && entry.request.engine === 'meeshy').map(({ request }) => send(request.target, request.targetLanguage)));
      try {
        if (readFor === identity && !awaitsServer()) return;
        const served = unwrap(await transport.request<readonly unknown[]>({ method: 'GET', path: translationRequestsEndpoints.root }));
        if (store.getState().identity !== identity) return;
        readFor = identity;
        if (Array.isArray(served)) served.forEach(receive);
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
