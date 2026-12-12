/**
 * LE VERDICT D'UNE TENTATIVE D'AVIS DE CAPTURE — un type, et sa seule
 * responsabilité : dire ce que la déclaration a fait d'UN message, assez
 * précisément pour que l'appelant choisisse PAR CAS et non par nom.
 */
/**
 * **LES CINQ SITUATIONS QUE `'already-noticed'` RECOUVRAIT SOUS UN SEUL NOM**
 * (#23408), dont TROIS ne sont pas des rejeux.
 *
 * « Ce site rend `already-noticed` » est vérifiable ; « `already-noticed`
 * signifie rejeu » est faux — et c'est sur cette seconde phrase que #23402
 * appuyait son discriminant de rendu. C'est la leçon 261 (une énumération porte
 * deux affirmations) posée non sur une liste de SITES mais sur **la valeur d'un
 * type somme**.
 *
 * | cas | est-ce un rejeu ? | son sort |
 * |---|---|---|
 * | `replayed` | **oui** — rien de neuf à compter | le SEUL qui ouvre le rendu de la déclaration (#23402) |
 * | `notice-gone` | **non** — l'avis est supprimé, mort, ou ne nomme pas ce message | paie |
 * | `count-capped` | **non** — c'est une capture NEUVE, au plafond de `MAX_CAPTURE_COUNT` | paie |
 * | `write-failed` | non — la réécriture a LEVÉ | paie la déclaration ; le jeton HORAIRE se rend (#20795, #23406) |
 * | `unidentified` | partiellement — aucun id d'avis mémorisé, ou aucune `captureId` déclarée | paie |
 *
 * **Deux des trois « non » sont atteignables sans aucun montage.**
 * `CAPTURE_NOTICE_RETENTION_MS` vaut 24 h et `CAPTURE_ONCE_TTL_SECONDS` ~48 h :
 * il existe donc, pour chaque message capturé, une fenêtre où l'`onceKey`
 * SURVIT à l'avis — un état normal du produit, qui rendait toute déclaration
 * nommant ce message remboursable. Et au plafond de comptage, `isNewCapture`
 * est faux par COURT-CIRCUIT : l'acteur obtenait des déclarations gratuites
 * avec un `captureId` neuf à chaque fois, pour des captures genuinement neuves.
 *
 * **`write-failed` et `count-capped` ont des sorts DIFFÉRENTS, et les confondre
 * est exactement ce que cette distinction défait.** Le premier est un débit
 * dont l'écriture n'a pas eu lieu : son jeton HORAIRE se rend, directement, par
 * la doctrine `givenBackOnFailure`. Le rendu de la DÉCLARATION, lui, est borné
 * par une allocation de REJEU — mêler les deux sémantiques laisserait des
 * rejeux épuiser le rendu des échecs.
 *
 * Le type est un SOMME à deux niveaux parce qu'il répond à deux questions : le
 * `kind` dit ce que la déclaration a fait de ce message (ce que `noticedMessageIds`
 * rapporte), la `reason` dit ce que le seau en doit.
 */
export type AlreadyNoticedReason = 'replayed' | 'notice-gone' | 'count-capped' | 'write-failed' | 'unidentified';

export type NoticeAttempt =
  | { readonly kind: 'written' }
  | { readonly kind: 'tallied' }
  | { readonly kind: 'budget-spent' }
  | { readonly kind: 'not-written' }
  | { readonly kind: 'already-noticed'; readonly reason: AlreadyNoticedReason };

export const alreadyNoticed = (reason: AlreadyNoticedReason): NoticeAttempt => ({ kind: 'already-noticed', reason });

/** Le seul verdict qui ouvre le rendu de la déclaration (#23402, resserré par #23408). */
export const isPureReplay = (attempt: NoticeAttempt): boolean =>
  attempt.kind === 'already-noticed' && attempt.reason === 'replayed';
