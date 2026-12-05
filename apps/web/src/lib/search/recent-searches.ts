import { safeLocalStorage, type SafeStorage } from '@/lib/storage';

/**
 * LES RECHERCHES RÉCENTES (#21983) — la jumelle web de « Recherches récentes »
 * de `GlobalSearchView` (iOS) : sous deux caractères, la recherche générale
 * propose de relancer une requête déjà faite. Gardées sur l'appareil, huit au
 * plus, la plus récente en tête, sans doublon — et PAR COMPTE : le web tient
 * plusieurs comptes sur un appareil, et ce qu'un compte a cherché ne se montre
 * pas à un autre ; sa déconnexion l'efface (`purgeAccountLocalData`).
 */

export const recentSearchesKey = (userId: string): string => `meeshy.search.recent.u_${userId}`;

export const RECENT_SEARCHES_MAX = 8;

const MIN_LENGTH = 2;

export function parseRecentSearches(raw: string | null): readonly string[] {
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string' && entry !== '').slice(0, RECENT_SEARCHES_MAX) : [];
  } catch {
    return [];
  }
}

export function rememberRecentSearch(list: readonly string[], query: string): readonly string[] {
  const trimmed = query.trim();
  if (trimmed.length < MIN_LENGTH) return list;
  return [trimmed, ...list.filter((entry) => entry !== trimmed)].slice(0, RECENT_SEARCHES_MAX);
}

export const forgetRecentSearch = (list: readonly string[], query: string): readonly string[] => list.filter((entry) => entry !== query);

export const readRecentSearches = (userId: string | null, storage: SafeStorage = safeLocalStorage()): readonly string[] =>
  userId === null ? [] : parseRecentSearches(storage.getItem(recentSearchesKey(userId)));

export function writeRecentSearches(userId: string | null, list: readonly string[], storage: SafeStorage = safeLocalStorage()): void {
  if (userId === null) return;
  if (list.length === 0) {
    storage.removeItem(recentSearchesKey(userId));
    return;
  }
  storage.setItem(recentSearchesKey(userId), JSON.stringify(list));
}
