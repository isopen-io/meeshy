## La préférence « requis plutôt qu'optionnel » tient tant que son PRIX tient — et la garde du compilateur se DÉPLACE d'un cran, elle ne se perd pas

**Mesuré le 2026-11-29 (#20982).** Le dépôt porte une doctrine écrite, et elle
est bonne : « un contrat optionnel ne se mesure pas : il se contente. Requis, le
compilateur NOMME les sites à moitié livrés — c'est la seule forme de cette
garde qui ne puisse pas se reperdre » (`offlineParticipantQueue.ts`, § `connectedUsers`).
Un lot devait faire descendre une dépendance de plus jusqu'à un site enfoui
(manager → `CallEventsHandler.setupCallEvents` → `call-controls` →
`call-reaction-events`), et la doctrine dit : paramètre REQUIS.

Le prix, mesuré : **260 erreurs `TS2554`** sur **44 suites** qui montent ce
gestionnaire avec trois ou quatre arguments — 243 « Expected 5, got 3 » et 17
« Expected 5, got 4 ».

Et ce prix était **invisible des deux gardes qu'on regarde d'abord** :
`tsc -p tsconfig.json` est vert, parce qu'il ne charge pas ces fichiers de
témoins ; `jest` est vert, parce que `ts-jest` ne compile que les fichiers
chargés. C'est le cliquet des tests jamais chargés (#6160) qui l'a dit, **336
contre un plafond de 76** — deux jobs plus loin.

> **Une préférence de conception est un arbitrage, donc elle a un prix, donc le
> prix se mesure avant d'être payé.** « Requis vaut mieux qu'optionnel » n'est
> pas faux ici : c'est juste que la mesure rend 260, et qu'aucun lot ne corrige
> 44 suites pour un cinquième paramètre.

### Ce qu'il faut faire au lieu de céder

La garde du compilateur ne se PERD pas quand un paramètre redevient optionnel —
elle se DÉPLACE au cran où elle est gratuite. Ici : le paramètre de
`setupCallEvents` est optionnel (et son doc-comment porte la mesure, pour que
le prochain lecteur ne le « corrige » pas), et `CallControlDeps.reactionMutations`
est un **champ requis à valeur nullable**. Le site qui monte les contrôles
d'appel ne compile pas s'il l'oublie ; le gestionnaire monté sans manager — ce
que font les 44 suites — rend `undefined`, et le transport en aval traite déjà
une valeur absente par un retour silencieux.

**Chercher le cran où « requis » coûte zéro, et y mettre la garde.** Un champ
d'un objet d'options construit à UN endroit coûte zéro ; un paramètre positionnel
d'une méthode appelée à quarante-quatre endroits coûte quarante-quatre.

### Corollaire : une dégradation ne doit jamais rendre l'état d'AVANT le lot

Le point qui décide que cet arbitrage est acceptable n'est pas son coût, c'est sa
forme d'échec. Transport absent ⇒ **aucune** audience servie (la réaction est
écrite, rien n'est diffusé) — et jamais « une audience sur trois », qui est
précisément l'état que le lot corrige. Une dégradation qui reproduit le défaut
rendrait le correctif indiscernable de son absence, et c'est le seul repli qu'il
faut refuser.
