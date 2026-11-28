/**
 * Le VERDICT d'une lecture de non-lu — un MODULE FEUILLE, sans aucun import
 * (#20825).
 *
 * Pourquoi feuille, et pas dans `unreadCountsCore.ts` où il est né : ce type
 * est un CONTRAT, lu par les cinq émetteurs de pastille, par la pastille d'app
 * et par quatre lectures REST. `unreadCountsCore.ts`, lui, tire le graphe de
 * modules du comptage (visibilité des avis de capture, masquage personnel,
 * journalisation enrichie, et les échéances de lecture éphémère qui en
 * dépendent). Le faire importer pour lire un discriminant de TYPE annulait
 * l'import PARESSEUX que `conversationUnreadBadge` pose exprès pour ne pas
 * charger ce graphe — mesuré : 39 suites cessaient de se charger.
 *
 * **Un contrat ne doit rien coûter à qui le lit.** `unreadCountsCore.ts` le
 * ré-exporte, pour que l'adresse historique reste valable.
 */

/**
 * Le compteur d'un plancher, ou l'AVEU qu'on ne l'a pas calculé (#20825).
 *
 * ─── Pourquoi un entier ne suffisait pas ─────────────────────────────────────
 *
 * `computeUnreadCounts` ne rejette jamais : son `catch` rend une carte de ZÉROS
 * aux mêmes clés, et la raison écrite sur place est juste — « un badge à 0 est
 * faux, un écran qui explose est pire ». Ce qui ne l'était pas, c'est que ce
 * zéro de repli et un VRAI zéro sont la même valeur : **le savoir était un
 * ENTIER, et un entier ne peut pas dire « je ne sais pas ».**
 *
 * Les quatre consommateurs de pastille lisaient donc une abstention comme une
 * affirmation. Sur un accroc Mongo, `conversation:unread-updated` partait en
 * `{ unreadCount: 0, bridge: null }` — « j'ai calculé : tu n'as rien de non lu,
 * et tu n'as aucun pont » — ce qui descend la pastille d'app iOS
 * (`recomputeTotalUnread`), efface la surcharge optimiste du web
 * (`clearOverride`) et ne se répare jamais seul : cet événement est le SEUL
 * signal vivant qui bouge la pastille, et la liste web tourne en
 * `staleTime: Infinity`.
 *
 * | valeur | ce qu'elle dit | ce que l'appelant fait |
 * |---|---|---|
 * | un entier | « j'ai compté, et voilà » | sert la pastille, et le pont qui la qualifie |
 * | `UNREAD_COUNT_UNAVAILABLE` | « je n'ai PAS compté » | se TAIT — jamais un zéro, jamais `bridge: null` |
 *
 * ─── Pourquoi pas `PlanOutcome` ──────────────────────────────────────────────
 *
 * `socketio/planOutcome.ts` porte le verdict à TROIS valeurs d'une lecture de
 * plan (`T | null | 'unavailable'`), et sa garde interdit de retaper cette union
 * à la main. Celui-ci en a DEUX : il n'existe pas de « pas de compteur pour ce
 * lecteur » — tout plancher soumis au calcul a un compteur, ou n'en a pas été
 * mesuré. Emprunter le générique à trois valeurs ferait porter à ce type une
 * valeur qu'aucun site ne peut produire, et dont tous devraient se défendre.
 */
export const UNREAD_COUNT_UNAVAILABLE = 'unavailable' as const;

export type UnreadCountOutcome = number | typeof UNREAD_COUNT_UNAVAILABLE;

/**
 * Ce qu'une passe de comptage rend : une entrée par plancher soumis, chacune
 * portant son compteur OU son aveu. Une entrée ABSENTE n'est pas une troisième
 * valeur — la carte est toujours complète sur les clés demandées, et c'est ce
 * que `displayUnreadCount` suppose de son `undefined`.
 */
export type UnreadCountOutcomes = ReadonlyMap<string, UnreadCountOutcome>;

/** Le compteur, s'il a été mesuré. Le discriminant, nommé une fois. */
export function isUnreadCountKnown(outcome: UnreadCountOutcome | undefined): outcome is number {
  return typeof outcome === 'number';
}

/**
 * Le repli d'AFFICHAGE, et il porte ce nom parce qu'il n'en est pas un autre :
 * zéro est ce qu'on MONTRE à défaut de savoir, jamais ce qu'on AFFIRME.
 *
 * Tout site qui l'appelle déclare, par cet appel, qu'une pastille à zéro y est
 * moins coûteuse qu'une absence de réponse — ce qui est vrai d'une lecture REST
 * (le client vient de la demander, il remplacera sa vue entière, et la
 * prochaine requête corrigera) et FAUX d'une poussée temps réel (elle écrase un
 * cache autoritaire que rien ne revisitera). Les quatre émetteurs de
 * `conversation:unread-updated` et de la pastille d'app ne l'appellent donc
 * pas : ils se taisent.
 */
export function displayUnreadCount(outcome: UnreadCountOutcome | undefined): number {
  return isUnreadCountKnown(outcome) ? outcome : 0;
}

/** La projection d'affichage d'une carte entière — même contrat, même raison. */
export function displayUnreadCounts(outcomes: UnreadCountOutcomes): Map<string, number> {
  return new Map([...outcomes].map(([id, outcome]) => [id, displayUnreadCount(outcome)]));
}

/**
 * Cliquet de TYPE, posé ici et pas dans un témoin : `tsconfig.json` EXCLUT
 * `__tests__`, donc une assertion posée là-bas ne serait jamais lue par `tsc`.
 * Même raison que `ServerEmitRatchet` et `PlanOutcomeRatchet`.
 *
 * Ce qu'il garde : l'aveu n'est PAS un nombre, donc aucun site ne peut le
 * servir comme une pastille sans l'avoir regardé.
 */
type Assert<T extends true> = T;
type Extends<A, B> = A extends B ? true : false;

export type UnreadCountOutcomeRatchet = [
  Assert<Extends<number, UnreadCountOutcome>>,
  Assert<Extends<typeof UNREAD_COUNT_UNAVAILABLE, UnreadCountOutcome>>,
  Assert<Extends<typeof UNREAD_COUNT_UNAVAILABLE, number> extends false ? true : false>,
];
