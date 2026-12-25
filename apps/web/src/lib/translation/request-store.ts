import { createStore, type StoreApi } from 'zustand/vanilla';

import type { TranslationFailureCode, TranslationRequest, TranslationTarget } from '@meeshy/shared/types/translation-request';
import { isSameLanguage, normalizeLanguageForDedup } from '@meeshy/shared/utils/language-normalize';
import { expireSilentTranslationRequest, isTranslationRequestSettled, reconcileTranslationRequest } from '@meeshy/shared/utils/translation-request';

import { safeLocalStorage, type SafeStorage } from '../storage';

import { decodeTranslationRequest } from './decode-request';

/**
 * LES DEMANDES DE TRADUCTION DE CET APPAREIL (#26314) — elles survivent à la
 * feuille, à l'écran et à l'app. Rangées par compte, effacées à la déconnexion ;
 * le serveur garde les siennes et les rend au retour. Aucun texte n'y entre.
 */
export type TranslationPlace =
  | { readonly kind: 'message'; readonly conversationId: string; readonly messageId: string }
  | { readonly kind: 'post'; readonly postId: string; readonly commentId?: string }
  | { readonly kind: 'story'; readonly storyId: string };

export type TranslationEntry = {
  readonly request: TranslationRequest;
  /** Où le contenu se lit ; `null` quand la demande vient d'un autre appareil. */
  readonly place: TranslationPlace | null;
  readonly isAnnounced: boolean;
  /** Le serveur ne l'a pas encore, et peut la recevoir : elle repart au prochain retour. */
  readonly isUnsent: boolean;
};

export type TranslationRequests = {
  readonly identity: string | null;
  readonly entries: Readonly<Record<string, TranslationEntry>>;
};

export const REQUEST_STORAGE_PREFIX = 'meeshy.translation-requests.';
const MAX_ENTRIES = 200;

export const translationEntryKey = (target: TranslationTarget, language: string): string =>
  [target.kind, target.id, target.part ?? '', normalizeLanguageForDedup(language)].join('|');

const keyOf = (request: TranslationRequest): string => translationEntryKey(request.target, request.targetLanguage);

const isPlace = (value: unknown): value is TranslationPlace => {
  if (typeof value !== 'object' || value === null) return false;
  const place = value as Record<string, unknown>;
  if (place.kind === 'message') return typeof place.conversationId === 'string' && typeof place.messageId === 'string';
  if (place.kind === 'story') return typeof place.storyId === 'string';
  return place.kind === 'post' && typeof place.postId === 'string' && (place.commentId === undefined || typeof place.commentId === 'string');
};

const entryFrom = (value: unknown): readonly TranslationEntry[] => {
  if (typeof value !== 'object' || value === null) return [];
  const { request, place, isAnnounced, isUnsent } = value as Record<string, unknown>;
  const read = decodeTranslationRequest(request);
  return read === null ? [] : [{ request: read, place: isPlace(place) ? place : null, isAnnounced: isAnnounced === true, isUnsent: isUnsent === true }];
};

const restored = (storage: SafeStorage, identity: string): TranslationRequests['entries'] => {
  try {
    const raw: unknown = JSON.parse(storage.getItem(`${REQUEST_STORAGE_PREFIX}${identity}`) ?? '[]');
    const entries = Array.isArray(raw) ? raw.flatMap(entryFrom) : [];
    return Object.fromEntries(entries.map((entry) => [keyOf(entry.request), entry]));
  } catch {
    return {};
  }
};

const newestFirst = (entries: readonly TranslationEntry[]): readonly TranslationEntry[] =>
  [...entries].sort((a, b) => Date.parse(b.request.updatedAt) - Date.parse(a.request.updatedAt));

export function createTranslationRequestStore(storage: SafeStorage = safeLocalStorage()) {
  const store: StoreApi<TranslationRequests> = createStore<TranslationRequests>(() => ({ identity: null, entries: {} }));

  const commit = (entries: TranslationRequests['entries']): void => {
    const { identity } = store.getState();
    if (identity === null) return;
    const kept = newestFirst(Object.values(entries)).slice(0, MAX_ENTRIES);
    store.setState({ entries: Object.fromEntries(kept.map((entry) => [keyOf(entry.request), entry])) });
    try {
      storage.setItem(`${REQUEST_STORAGE_PREFIX}${identity}`, JSON.stringify(kept));
    } catch {
      return;
    }
  };

  const put = (entry: TranslationEntry): void => commit({ ...store.getState().entries, [keyOf(entry.request)]: entry });

  return {
    store,
    /** `null` à la déconnexion : ce que ce compte avait demandé quitte l'appareil. */
    bind: (identity: string | null): void => {
      const previous = store.getState().identity;
      if (previous === identity) return;
      if (previous !== null) storage.removeItem(`${REQUEST_STORAGE_PREFIX}${previous}`);
      store.setState({ identity, entries: identity === null ? {} : restored(storage, identity) });
    },
    begin: (input: { readonly target: TranslationTarget; readonly language: string; readonly place: TranslationPlace | null; readonly engine: TranslationRequest['engine']; readonly mayReachServer: boolean; readonly now: number }): void => {
      const at = new Date(input.now).toISOString();
      put({
        request: {
          target: input.target,
          sourceLanguage: null,
          targetLanguage: input.language,
          contentVersion: 'local',
          engine: input.engine,
          stages: [{ kind: 'text', state: 'pending' }],
          state: 'pending',
          failure: null,
          requestedAt: at,
          updatedAt: at,
        },
        place: input.place,
        isAnnounced: false,
        isUnsent: input.mayReachServer,
      });
    },
    /**
     * Ce que le serveur dit d'une demande. Une demande déjà conclue que cet
     * appareil n'a jamais vue a été annoncée ailleurs : elle entre muette.
     */
    receive: (served: TranslationRequest): TranslationEntry => {
      const known = store.getState().entries[keyOf(served)];
      const entry: TranslationEntry =
        known === undefined
          ? { request: served, place: null, isAnnounced: isTranslationRequestSettled(served.state), isUnsent: false }
          : {
              ...known,
              request: known.request.contentVersion === 'local' ? served : reconcileTranslationRequest(known.request, served),
              isUnsent: false,
            };
      put(entry);
      return entry;
    },
    settle: (key: string, outcome: { readonly state: 'ready' } | { readonly state: 'failed'; readonly failure: TranslationFailureCode }, now: number): void => {
      const entry = store.getState().entries[key];
      if (entry === undefined || isTranslationRequestSettled(entry.request.state)) return;
      const failure = outcome.state === 'failed' ? outcome.failure : null;
      put({
        ...entry,
        isUnsent: false,
        request: {
          ...entry.request,
          state: outcome.state,
          failure,
          stages: entry.request.stages.map((stage) =>
            stage.state === 'ready' || stage.state === 'skipped' ? stage : failure === null ? { kind: stage.kind, state: 'ready' as const } : { kind: stage.kind, state: 'failed' as const, failure },
          ),
          updatedAt: new Date(now).toISOString(),
        },
      });
    },
    markAnnounced: (key: string): void => {
      const entry = store.getState().entries[key];
      if (entry !== undefined && !entry.isAnnounced) put({ ...entry, isAnnounced: true });
    },
    /** Une demande sans nouvelle depuis trop longtemps a échoué ; l'écran ne tourne pas sans fin. */
    expire: (now: number): void => {
      const { entries } = store.getState();
      const next = Object.entries(entries).map(([key, entry]) => [key, { entry, request: expireSilentTranslationRequest(entry.request, now) }] as const);
      if (next.every(([, { entry, request }]) => entry.request === request)) return;
      commit(Object.fromEntries(next.map(([key, { entry, request }]) => [key, entry.request === request ? entry : { ...entry, request, isUnsent: false }])));
    },
  };
}

export type TranslationRequestStore = ReturnType<typeof createTranslationRequestStore>;

export const translationRequestStore = createTranslationRequestStore();

/** Les demandes d'un contenu, toutes langues confondues. */
export const requestsForContent = (entries: TranslationRequests['entries'], target: TranslationTarget): readonly TranslationEntry[] =>
  Object.values(entries).filter(({ request }) => request.target.kind === target.kind && request.target.id === target.id && (request.target.part ?? '') === (target.part ?? ''));

export const requestInto = (entries: readonly TranslationEntry[], language: string): TranslationEntry | undefined =>
  entries.find(({ request }) => isSameLanguage(request.targetLanguage, language));
