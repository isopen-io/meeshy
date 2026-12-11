/**
 * **UN COMPTE PURGÉ DISPARAÎT DES LISTES DÉJÀ EN CACHE** (#23314).
 *
 * `anonymizeUserIdentity` (`AccountPurgeService.ts`) remet le pseudo, le nom,
 * la photo, la bannière et le contour de la ligne `User` à la pierre tombale —
 * et n'annonçait RIEN. Le nom et l'avatar du compte effacé restaient donc dans
 * les listes déjà en cache des autres, c'est-à-dire dans une copie de donnée
 * personnelle que la purge est censée faire disparaître (RGPD art. 17).
 *
 * TODO(#23314) — la capture et l'annonce.
 */
export {};
