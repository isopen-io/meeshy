import { readFileSync } from 'node:fs';

/**
 * UN LECTEUR QUI A CHOISI « TRADUIRE AUTOMATIQUEMENT » (#26314) — posé avant le
 * premier rendu, comme le cache de sa visite précédente. Sans ce choix, tout
 * contenu se lit dans sa langue d'origine : les gardes qui vérifient QUELLE
 * traduction se lit se placent donc ici, sur la construction de fixtures (aucun
 * compte, passerelle locale). Ce mode traduit d'abord vers la langue de
 * l'interface : `interfaceLanguage` la pose quand le navigateur en parle une autre.
 */
const SOURCE = readFileSync(new URL('../../src/lib/api/query-client.ts', import.meta.url), 'utf8');
const SCHEMA = Number(/export const CACHE_SCHEMA = (\d+);/.exec(SOURCE)?.[1]);
if (!Number.isInteger(SCHEMA)) throw new Error('CACHE_SCHEMA introuvable dans src/lib/api/query-client.ts');

const QUERY_KEY = ['me', 'app-preferences'];

export const readTranslated = (context, { apiBase = 'http://127.0.0.1:3000', interfaceLanguage = null } = {}) =>
  context.addInitScript(
    ({ buster, queryKey, interfaceLanguage }) => {
      try {
        if (interfaceLanguage !== null) localStorage.setItem('meeshy.interface-language', interfaceLanguage);
        if (localStorage.getItem('meeshy.query-cache') !== null) return;
        const now = Date.now();
        const state = {
          data: { translationDisplay: 'translated' },
          dataUpdateCount: 1,
          dataUpdatedAt: now,
          error: null,
          errorUpdateCount: 0,
          errorUpdatedAt: 0,
          fetchFailureCount: 0,
          fetchFailureReason: null,
          fetchMeta: null,
          isInvalidated: false,
          status: 'success',
          fetchStatus: 'idle',
        };
        const queries = [{ dehydratedAt: now, state, queryKey, queryHash: JSON.stringify(queryKey) }];
        localStorage.setItem('meeshy.query-cache', JSON.stringify({ buster, state: { mutations: [], queries }, reactions: {} }));
      } catch {
        /* navigation privée : la garde verra l'original, et le dira. */
      }
    },
    { buster: `${SCHEMA}:${apiBase}:anonymous`, queryKey: QUERY_KEY, interfaceLanguage },
  );

/** Le même choix, servi par `GET /me/preferences` : pour les gardes sur la construction `gateway`. */
export const AUTOMATIC_TRANSLATION = {
  application: { theme: 'auto', translationDisplay: 'translated' },
  notification: { pushEnabled: true, soundEnabled: true, contactActivityEnabled: true },
  privacy: {
    showOnlineStatus: true,
    showLastSeen: true,
    showReadReceipts: true,
    showTypingIndicator: true,
    hideProfileFromSearch: false,
    acceptCallsFromNonContacts: true,
    notifyContactsOnReturn: true,
  },
};
