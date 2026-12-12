# Cycle 272 — un invariant de salon dit ce que son REGISTRE ne couvre pas (#21127)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-u5udmv` ·
**`dev` contenue** : `b56321935` (les cycles 268 à 271, fusionnés) ·
**Issue** : #21127 · **Milestone** (créé) : « Un invariant de salon dit
exactement ce qu'il couvre, filtre et registre distingués »

## Le lot

#21081 a rendu node-indépendantes les quatre EXCLUSIONS de confidentialité du
salon et a réécrit les en-têtes en « **la grappe entière** ». La phrase est
juste du FILTRE — et elle se relit comme « ce handler est correct en grappe ».
Les REGISTRES de ces mêmes handlers sont restés des `Map` d'INSTANCE.

> « Un invariant annoncé plus fort qu'il n'est vaut moins que pas d'invariant »
> (#16800) — la faute que #21081 reprochait à l'état d'avant, et que sa propre
> phrase a recréée par contagion.

## Les trois registres, REMESURÉS (l'issue datait de #21081)

| site | registre | conséquence à ≥ 2 nœuds | suivi |
|---|---|---|---|
| `StatusHandler` | `activeTypers` + `userSockets` | la suppression multi-appareil ne voit que ce processus : un `typing:stop` rétracte une pastille qu'un second appareil doit garder. UX, borné à 15 s par les trois clients | **#23598** |
| `ConversationViewingHandler` | `bySocket` / `byConversation` | `viewersOf`, `isHere`, et la sonde ne listent que les regards de ce nœud | **#23599** |
| `LocationHandler` | `sessions` | `replayLiveLocationsTo` manque les partages hébergés ailleurs | **#23600** |

**Aucun n'est une fuite** : chacun en dit MOINS, jamais plus. Et à un nœud —
ce que le dépôt déploie (`container_name` fixe, aucun `replicas`) — les trois
registres SONT la vérité.

### Ce que la mesure a ajouté

L'issue nommait UN lecteur de la sonde des regards (« la batterie des Proches,
#14147 »). Il y en a **TROIS** : `phoneCallDeps`, `phoneReachabilityDeps` et
`localTimeDeps`. C'est la leçon 261 sur l'énumération d'une issue, et c'est
écrit dans #23599 — parce que les trois n'ont pas la même tolérance à un
`false` faux : la batterie décide d'une ÉCONOMIE, la joignabilité d'une
ANNONCE.

Et la sonde est **synchrone** (`(userId, conversationId) => boolean`) : un
registre partagé la rendrait asynchrone, ce qui touche ses trois appelants.
C'est le genre de contrainte qui décide d'un mécanisme, et elle est consignée
avant que quiconque choisisse.

## Le budget a décidé de la longueur, et il faut le dire

`LocationHandler.ts` était à **993** lignes. Mon premier commentaire l'a porté
à **1 012** — hors budget — et le cliquet (#4426) a rougi sur ses deux règles.
Le plafond étant `>= 1000`, le commentaire ne pouvait faire que **six lignes**.

> **Le remède n'est pas une ligne de dette** (interdit : « ajouter à un fichier
> déjà hors budget »), **c'est que le raisonnement vive dans l'ISSUE et que le
> site n'en garde que le verdict et son renvoi.** C'est d'ailleurs la règle du
> dépôt — ce qu'on découvre devient une issue, jamais une ligne dans un
> fichier — et la contrainte de budget l'a imposée au seul des trois sites qui
> y était exposé. Les trois commentaires ne sont donc PAS de même longueur, et
> c'est la raison.

## Preuve

| gate | résultat |
|---|---|
| `tsc --noEmit` | vert |
| suites des trois handlers | **133 verts** |
| cliquets de budget (fichiers + suites) | **11 verts** — `LocationHandler.ts` à **999** |
| cliquets, balayages et gardes de la passerelle | **224 suites / 3 152 témoins verts** |

## Ce que ce lot ne ferme pas

Les trois registres eux-mêmes : **#23598**, **#23599**, **#23600**, chacun
instruit, chacun explicitement **à ne pas faire avant #9232** — à un nœud, ils
n'auraient rien à corriger.
