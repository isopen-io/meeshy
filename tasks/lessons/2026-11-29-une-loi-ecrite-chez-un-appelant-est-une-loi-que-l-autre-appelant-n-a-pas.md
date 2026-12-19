## Une loi écrite chez UN appelant est une loi que l'AUTRE appelant n'a pas — et la moitié déjà appliquée se lit comme une preuve, jamais comme une excuse

**Mesuré le 2026-11-29 (#20986).** `resolveConversationLastReaction` sert
l'extrait de la dernière réaction d'une conversation à ses DEUX consommateurs —
le fan-out `conversation:updated` et `GET /conversations` — et n'appliquait
aucune des deux lois de masquage PERSONNEL (« supprimer pour moi »,
« effacer l'historique »), pourtant appliquées partout ailleurs **sur la même
ligne de liste**.

En instruisant, une surprise : **l'une des deux lois était déjà honorée sur
REST.** Pas dans le résolveur — chez son APPELANT, qui replie
`clearHistoryBefore` dans le plancher d'historique qu'il lui passe :

```ts
historyFloorFor: (id) => max(historyFloors.get(id), clearHistoryBeforeById.get(id))
```

Il était donc tentant de conclure « à moitié déjà fait, donc à moitié moins
grave ». C'est l'inverse :

> **Une loi dont une moitié vit chez un appelant est une loi que l'autre appelant
> n'a pas** — et on ne le voit pas en lisant le résolveur (il a l'air de ne rien
> appliquer, donc on cherche une garde absente *partout*), ni en lisant
> l'appelant conforme (il a l'air complet). On le voit en mettant les DEUX
> appelants côte à côte et en demandant, loi par loi : *lequel la paie, et où ?*

La moitié conforme n'excuse rien ; elle **démontre** le mécanisme. Ce que
l'appelant REST replie dans le plancher, le fan-out ne le repliait nulle part, et
rien ne pouvait le signaler puisque la loi n'avait jamais eu d'adresse commune.

### Le corollaire d'instrument : une sonde rend un VERDICT, elle ne décide pas

La sonde des deux tables existait — **en ligne** dans
`resolvePersonalPreviewOverrides`. Une loi écrite en ligne chez un consommateur
n'est pas une loi du dépôt : c'est une loi de ce consommateur. L'extraire était
le lot. Mais l'extraire telle quelle aurait imposé son ARBITRAGE, et les deux
consommateurs n'ont pas le même :

| consommateur | lecture tombée | pourquoi |
|---|---|---|
| aperçu poussé | **fail-OPEN** | dégrader en fermé ferait disparaître la ligne de liste de TOUTE une conversation |
| extrait de réaction | **fail-CLOSED** | ce qu'on perd en se taisant est « Alice a réagi ❤️ » ; ce qu'on risque est le TEXTE d'un message que ce lecteur a retiré de sa vue |

D'où `{ hiddenFor, complete }` et un verdict `visible | masked | unknown`. **Un
booléen aurait forcé la sonde à trancher pour les deux, et elle aurait tranché
faux pour l'un.** Quand on mutualise une garde entre deux sites, mutualiser la
MESURE est juste ; mutualiser l'ARBITRAGE demande d'abord de vérifier que les
deux plateaux ont le même poids.

### Et le rouge que la nouvelle garde rend ne ressemble pas à ce qu'il est

Cinq harnais existants sont tombés, non pas parce qu'ils assertaient du faux mais
parce qu'ils **ne modélisaient pas les deux tables** : la sonde levait, rendait
`unknown`, et la garde fail-closed faisait taire l'extrait. **Quand la nouvelle
loi est fail-CLOSED, un double incomplet ne ressemble pas à « double
incomplet » : il ressemble à « le lot a cassé le comportement »** — et la
tentation est alors de relâcher la garde plutôt que de compléter le double.
Lire d'abord CE QUE le double ne modélise pas.
