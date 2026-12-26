import { createStore, type StoreApi } from 'zustand/vanilla';

import type { TranslationFailureCode, TranslationRequest, TranslationTarget } from '@meeshy/shared/types/translation-request';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import {
  announceTranslationRequest,
  beginTranslationRequest,
  expireTranslationRequests,
  receiveTranslationRequest,
  settleTranslationRequest,
  translationLedgerOf,
  type TranslationEntries,
  type TranslationEntry,
  type TranslationPlace,
} from '@meeshy/shared/utils/translation-request-ledger';

import { safeLocalStorage, type SafeStorage } from '../storage';

import { decodeTranslationRequest } from './decode-request';

/**
 * LES DEMANDES DE TRADUCTION DE CET APPAREIL (#26314) — elles survivent à la
 * feuille, à l'écran et à l'app. Rangées par compte, effacées à la déconnexion ;
 * le serveur garde les siennes et les rend au retour. Ce que devient une demande
 * est la loi partagée `translation-request-ledger` ; ici, le compte et le stockage.
 */
export type TranslationRequests = {
  readonly identity: string | null;
  readonly entries: TranslationEntries;
};

export const REQUEST_STORAGE_PREFIX = 'meeshy.translation-requests.';

const isPlace = (value: unknown): value is TranslationPlace => {
  if (typeof value !== 'object' || value === null) return false;
  const place = value as Record<string, unknown>;
  if (place.kind === 'message') return typeof place.conversationId === 'string' && typeof place.messageId === 'string';
  const mayBeComment = place.commentId === undefined || typeof place.commentId === 'string';
  return mayBeComment && ((place.kind === 'post' && typeof place.postId === 'string') || (place.kind === 'story' && typeof place.storyId === 'string'));
};

const entryFrom = (value: unknown): readonly TranslationEntry[] => {
  if (typeof value !== 'object' || value === null) return [];
  const { request, place, isAnnounced, isUnsent } = value as Record<string, unknown>;
  const read = decodeTranslationRequest(request);
  return read === null ? [] : [{ request: read, place: isPlace(place) ? place : null, isAnnounced: isAnnounced === true, isUnsent: isUnsent === true }];
};

const restored = (storage: SafeStorage, identity: string): TranslationEntries => {
  try {
    const raw: unknown = JSON.parse(storage.getItem(`${REQUEST_STORAGE_PREFIX}${identity}`) ?? '[]');
    return translationLedgerOf(Array.isArray(raw) ? raw.flatMap(entryFrom) : []);
  } catch {
    return {};
  }
};

export function createTranslationRequestStore(storage: SafeStorage = safeLocalStorage()) {
  const store: StoreApi<TranslationRequests> = createStore<TranslationRequests>(() => ({ identity: null, entries: {} }));

  const commit = (next: (entries: TranslationEntries) => TranslationEntries): void => {
    const { identity, entries: known } = store.getState();
    const entries = next(known);
    if (identity === null || entries === known) return;
    store.setState({ entries });
    try {
      storage.setItem(`${REQUEST_STORAGE_PREFIX}${identity}`, JSON.stringify(Object.values(entries)));
    } catch {
      return;
    }
  };

  return {
    store,
    /** `null` à la déconnexion : ce que ce compte avait demandé quitte l'appareil. */
    bind: (identity: string | null): void => {
      const previous = store.getState().identity;
      if (previous === identity) return;
      if (previous !== null) storage.removeItem(`${REQUEST_STORAGE_PREFIX}${previous}`);
      store.setState({ identity, entries: identity === null ? {} : restored(storage, identity) });
    },
    begin: (input: Parameters<typeof beginTranslationRequest>[1]): void => commit((entries) => beginTranslationRequest(entries, input)),
    receive: (served: TranslationRequest): void => commit((entries) => receiveTranslationRequest(entries, served)),
    settle: (key: string, outcome: { readonly state: 'ready' } | { readonly state: 'failed'; readonly failure: TranslationFailureCode }, now: number): void =>
      commit((entries) => settleTranslationRequest(entries, key, outcome.state === 'failed' ? outcome.failure : null, now)),
    markAnnounced: (key: string): void => commit((entries) => announceTranslationRequest(entries, key)),
    expire: (now: number): void => commit((entries) => expireTranslationRequests(entries, now)),
  };
}

export type TranslationRequestStore = ReturnType<typeof createTranslationRequestStore>;

export const translationRequestStore = createTranslationRequestStore();

/** Les demandes d'un contenu, toutes langues confondues. */
export const requestsForContent = (entries: TranslationEntries, target: TranslationTarget): readonly TranslationEntry[] =>
  Object.values(entries).filter(({ request }) => request.target.kind === target.kind && request.target.id === target.id && (request.target.part ?? '') === (target.part ?? ''));

export const requestInto = (entries: readonly TranslationEntry[], language: string): TranslationEntry | undefined =>
  entries.find(({ request }) => isSameLanguage(request.targetLanguage, language));
