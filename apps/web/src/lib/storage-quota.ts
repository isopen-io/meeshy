const QUOTA_ERROR_NAMES: readonly string[] = ['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED'];

/**
 * LE NAVIGATEUR EST PLEIN — `localStorage` comme IndexedDB le disent par le NOM
 * de l'erreur (un `DOMException` n'hérite pas d'`Error` partout) ; Firefox a
 * longtemps porté le sien. Une seule lecture pour le carnet de photos et les
 * pièces du brouillon (#24425). Module à part de `storage.ts`, qui sert la
 * première peinture : ses seuls lecteurs se chargent à la demande.
 */
export const isStorageQuotaError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'name' in error && typeof error.name === 'string' && QUOTA_ERROR_NAMES.includes(error.name);
