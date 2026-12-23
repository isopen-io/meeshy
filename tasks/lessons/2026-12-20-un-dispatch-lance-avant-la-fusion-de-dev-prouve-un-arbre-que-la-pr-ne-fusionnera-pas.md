## 2026-12-20 — Un dispatch lancé avant la fusion de `dev` prouve un arbre que la PR ne fusionnera pas

**Date** : 2026-12-20 · **Lot** : #25049 (cycle 316) · **Mesuré** : 3 runs
dispatchés à 03:03, `dev` avancée de **17 commits** pendant l'attente, 2 runs
annulés à 04:31 par la gestion de la file Mac — **zéro verdict utilisable**.

### Ce qui s'est passé

La leçon du 2026-12-19 (#24770) dit la bonne règle : sous `PR_CI_GEL`,
« **arrêter l'arbre, rejouer les gardes localement sur l'arbre final, dispatcher
une fois** ». Je l'ai appliquée — et j'ai lu « l'arbre final » comme *mon* arbre.

L'arbre final d'une PR n'est pas celui du lot : c'est **celui qui fusionnera**,
donc celui qui CONTIENT la tête de `dev` (directive #18654). J'ai dispatché à
03:03 sur une base qui datait de 02:59, puis attendu les runners Mac pendant
90 minutes. Pendant ce temps `dev` a pris 17 commits — dont la PR #25048, qui
touchait le voisinage immédiat du lot (`OutboxUnknownKindPurge`,
`OfflineQueue+Recovery`). **Même verts, mes trois runs n'auraient rien prouvé de
l'arbre que la PR allait fusionner.**

Le hasard a tranché avant moi : à 04:31, une autre session a annulé une volée de
runs iOS pour libérer les Mac au profit de `dev`, et mes deux runs macOS sont
partis avec. Le « Build app » tournait depuis 20 minutes ; le « Build SDK »
attendait un runner depuis 67.

### La leçon

> **L'ordre n'est pas « geler, dispatcher, puis fusionner `dev` » mais
> « fusionner `dev`, geler, dispatcher ».** Les deux directives se lisent
> ensemble : #18654 dit QUEL arbre prouver, #24770 dit COMBIEN de fois. Jouer la
> seconde sans la première, c'est payer un verdict complet pour un arbre
> hypothétique.

Le signe qu'on est en train de le payer, et il est mesurable : **`git rev-list
--left-right --count HEAD...origin/dev` rend un nombre à droite** au moment de
dispatcher. S'il n'est pas zéro, le dispatch prouve autre chose que ce qui
fusionnera.

### Corollaire, parce que l'attente est longue sur ce dépôt

Sur une file Mac saturée (mesuré : cinq runs plus anciens devant, 90 minutes
d'attente), **la fenêtre entre le dispatch et le verdict est assez large pour que
`dev` bouge à coup sûr**. La question à se poser avant de dispatcher n'est donc
pas « mon arbre est-il arrêté ? » mais **« ma base est-elle la tête de `dev`, à
cette seconde ? »** — et, le verdict obtenu, « l'est-elle encore ? ». Une
divergence rouverte après un vert n'annule pas la preuve du code, mais elle
rouvre la question de l'intégration : c'est le moment de relire ce que `dev` a
apporté dans le voisinage du lot, pas de refuser la fusion.

### Et un run annulé par la gestion de la file n'accuse personne

Les deux runs rendent `cancelled` sur leur job de compilation et **`failure` sur
leur agrégateur** (`Verdict iOS SDK`, `Verdict iOS (tests)`) — la forme exacte
d'un lot cassé, pour une cause qui ne lui appartient pas. Le discriminant est
dans les horodatages : deux runs de deux workflows DIFFÉRENTS annulés à la même
minute, sans aucune poussée sur la branche, et des runs de `dev` démarrés dans
les deux minutes qui suivent. Cela se dit sur la PR, une fois, avec les heures —
sans quoi la personne qui l'ouvre lit « rouge ».
