import type { QueryClient } from '@tanstack/react-query';

import * as translationDisplayEndpoints from '@meeshy/shared/api/endpoints/translation-display';
import { TRANSLATABLE_CONTENT_KINDS, TRANSLATION_ENGINES, type TranslationDefaultRule } from '@meeshy/shared/utils/translation-display';

import { unwrap } from './client';
import type { HttpTransport } from './http';
import { TRANSLATION_RULES_QUERY_KEY } from './me-keys';
import type { SessionState } from './session';

/**
 * LES PAIRES OUVERTES PAR LE SERVEUR (#26314) — `GET /translation-display`. Une
 * liste qui ne se lit pas ENTIÈREMENT vaut une liste vide : une moitié de liste
 * traduirait une partie que personne n'a choisie.
 */
const KINDS: readonly unknown[] = [...TRANSLATABLE_CONTENT_KINDS, '*'];
const ENGINES: readonly unknown[] = [...TRANSLATION_ENGINES, '*'];

const isRule = (value: unknown): value is TranslationDefaultRule => {
  if (typeof value !== 'object' || value === null) return false;
  const { source, target, kind, engine } = value as Record<string, unknown>;
  return typeof source === 'string' && typeof target === 'string' && KINDS.includes(kind) && ENGINES.includes(engine);
};

export function decodeTranslationRules(raw: unknown): readonly TranslationDefaultRule[] {
  const rules = typeof raw === 'object' && raw !== null ? (raw as { readonly defaultRules?: unknown }).defaultRules : undefined;
  return Array.isArray(rules) && rules.every(isRule) ? rules : [];
}

export const TRANSLATION_RULES_STALE_TIME = 60_000;

type SessionSource = {
  getState(): { readonly session: SessionState };
  subscribe(listener: (state: { readonly session: SessionState }) => void): () => void;
};

const accountOf = (session: SessionState): string | null => (session.status === 'authenticated' ? session.user.id : null);

/** Relit les paires à chaque connexion et à chaque retour au premier plan. Un échec garde les dernières connues. */
export function syncTranslationRules(params: {
  readonly sessionStore: SessionSource;
  readonly queryClient: QueryClient;
  readonly deps: { readonly transport: HttpTransport };
  readonly page: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
}): () => void {
  const { sessionStore, queryClient, deps, page } = params;
  const refresh = (): void => {
    if (accountOf(sessionStore.getState().session) === null) return;
    void queryClient
      .fetchQuery({
        queryKey: TRANSLATION_RULES_QUERY_KEY,
        staleTime: TRANSLATION_RULES_STALE_TIME,
        retry: false,
        queryFn: async ({ signal }) =>
          decodeTranslationRules(unwrap(await deps.transport.request<unknown>({ method: 'GET', path: translationDisplayEndpoints.root, signal }))),
      })
      .catch(() => undefined);
  };
  const onVisible = (): void => {
    if (page.visibilityState === 'visible') refresh();
  };
  let account = accountOf(sessionStore.getState().session);
  refresh();
  const stop = sessionStore.subscribe(({ session }) => {
    const next = accountOf(session);
    if (next === account) return;
    account = next;
    refresh();
  });
  page.addEventListener('visibilitychange', onVisible);
  return () => {
    stop();
    page.removeEventListener('visibilitychange', onVisible);
  };
}
