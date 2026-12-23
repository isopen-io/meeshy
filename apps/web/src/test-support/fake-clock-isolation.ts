import { afterEach, jest } from 'bun:test';

/**
 * L'HORLOGE SIMULÉE NE SURVIT PAS AU TÉMOIN QUI LA POSE (#25833).
 *
 * Mesuré sous bun 1.3.14 (celui de la CI) comme 1.4.4 : tant que `jest.useFakeTimers()` est posé, `Date.now()`,
 * `performance.now()`, `process.hrtime` et `Bun.nanoseconds()` sont FIGÉS, et le délai par témoin de `bun test` aussi.
 * Une horloge laissée posée ne fait donc pas tomber le témoin suivant en délai dépassé : elle l'arrête pour toujours,
 * et avec lui les 2 500 fichiers qui partagent ce processus.
 *
 * Ce que #25833 avait pris pour un défaut de bun — « une minuterie réelle qui échoit pendant l'horloge simulée fige
 * les minuteries réelles suivantes » — n'en est pas un : sa reproduction attendait 30 ms par une boucle sur
 * `performance.now()`, qui ne finit jamais sous une horloge figée. La même reproduction, où le temps réel passe par
 * `Atomics.wait`, rend toutes ses minuteries (`fake-clock-isolation.test.ts` l'épingle). `useRealTimers()` jette
 * aussi les minuteries simulées en attente : rendre l'horloge suffit à vider.
 *
 * Chaque fichier rend son horloge (garde `scripts/check-test-fake-clock-restoration.mjs`) ; ce préchargement est le
 * filet du chemin d'échec — un `afterEach` qui lève avant sa dernière ligne. Il passe après les crochets du fichier,
 * donc un démontage s'y joue encore sur l'horloge que le témoin a posée.
 */
afterEach(() => {
  jest.useRealTimers();
});
