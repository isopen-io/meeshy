## 2026-12-20 — Chercher la FORME que la plateforme de référence donne à un risque rend « rien à corriger »

**Date** : 2026-12-20 · **Lot** : #25089 (cycle 318 de la routine d'amélioration
continue) · **Parents** : #25049, #25058 (la même propriété sur iOS)

### Ce qui s'est passé

L'issue demandait de porter sur Android la propriété « toute **colonne d'enum non
optionnelle d'une entité Room** a son repli de lecture ou sa purge déclarée »,
en prévenant que « Room a ses propres mécanismes (`@TypeConverter`) ».

Mesuré : **il n'y a ni colonne d'enum, ni `@TypeConverter`** dans tout
`apps/android` — zéro des deux, sur 32 entités et 198 colonnes. Room ne décode
aucun enum ici.

Un relevé mené sur la forme demandée aurait donc rendu **« rien à corriger »** —
et cette réponse-là a la forme d'une autorisation.

Le risque existait pourtant, entier, un cran plus bas : dans les **mappeurs**.
`LocalSendState.valueOf` emportait le FIL ENTIER d'une conversation (le mappeur
décode une liste, sans `runCatching` par ligne) et `OutboxState.valueOf`
emportait TOUTE LA LANE d'envoi (le drainer lit l'état dans le `filter` qui
précède sa boucle).

### La règle

> **Un risque se porte d'une plateforme à l'autre par son OPÉRATION, jamais par
> la forme que la plateforme de référence lui donne.** Ici l'opération est
> « convertir une chaîne persistée en cas d'enum » ; sa forme iOS est le décodage
> d'un record, sa forme Android est un `valueOf` dans un mappeur. Chercher la
> forme rend zéro résultat ; chercher l'opération les trouve tous les deux.

Le discriminant pratique : nommer l'opération en une phrase SANS citer un type
de la plateforme de référence. « Une colonne d'enum d'une entité Room » cite
Room ; « une chaîne persistée lue comme un cas d'enum » ne cite personne, et
c'est elle qui se balaye.

### Le corollaire, mesuré le même jour

Le voisin immédiat était déjà protégé dans les DEUX cas : `kindEnum` rend `null`
et porte, deux lignes au-dessus de `stateEnum`, le commentaire « Never
`OutboxKind.valueOf`, which throws » ; `LocalMessageHydration` enveloppe son
`toLocalMessage` dans un `runCatching` que `MessageCacheSource` n'a pas.

> **Un défaut dont le voisin porte déjà le remède ne se trouve pas en cherchant
> « qui applique la règle ? »** — la règle est écrite, à côté, par la même main,
> et sa présence rassure. Il se trouve en cherchant **« où la même opération se
> fait-elle SANS elle ? »**, ce qui n'est pas une lecture mais un balayage.

### Et la non-vacuité peut se prouver à l'envers

L'auto-test de la garde attendait qu'une conversion « hors de tout site de
lecture » rende VERT. Elle rendait ROUGE — non pas parce que la règle la
refusait, mais parce que ce corpus de témoin n'avait **aucun site de lecture**,
donc c'était la sonde de vacuité qui parlait. Le témoin affirmait la bonne
propriété pour la mauvaise raison, et l'inverse serait arrivé un jour.

> Tout témoin qui attend un VERT d'une garde à sonde de vacuité doit affirmer, à
> côté, que **son corpus n'est pas vide** — sans quoi son vert vient de rien.
