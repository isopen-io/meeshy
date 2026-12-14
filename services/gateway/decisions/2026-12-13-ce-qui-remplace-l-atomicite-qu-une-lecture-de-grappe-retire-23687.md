## Ce qui remplace l'atomicité qu'une lecture de grappe retire (#23687)

### Contexte

#23599 a rendu `isHere` conscient de la grappe, donc **asynchrone**. #23687 a
été ouverte AVANT cette livraison, pour nommer l'obstacle : trois sites de
`ConversationViewingHandler` se tenaient entre une mutation **synchrone** du
registre et la décision qui en dépend, et l'un d'eux ÉCRIVAIT son argument de
correction —

> « Pas de `inOrder` : les mutations du registre sont SYNCHRONES, donc atomiques
> vis-à-vis de la boucle d'événements, et le seul `await` vient après elles. »

> **Rendre une lecture asynchrone n'est pas un changement de signature : c'est
> l'ouverture d'une fenêtre d'entrelacement.** La question n'est pas « qui
> appelle cette fonction ? » mais **« quel invariant son appelant tire-t-il du
> fait qu'elle rend tout de suite ? »**

### Le verdict, par site, sur mesure

**#23599 a traité trois des quatre sites sans les écrire comme tels.** Ce lot
les STATUE et les met sous témoin ; il ne change aucun comportement.

| site | verdict | ce qui remplace l'atomicité |
|---|---|---|
| `retract`, geste du **MÊME** socket | **FERMÉ** | la file `inOrder` — mesuré à ses cinq points d'entrée (`handleStop`, `handleActivity`, `handleAppState`, `handleStart` donc `evictViewedBeyondCap`, `handleSocketDisconnecting`) |
| `retract`, geste d'un **AUTRE** socket du compte | **FERMÉ à un nœud** | `isHereGiven` interroge `isHereLocally` **APRÈS** l'`await`, donc sur la carte VIVANTE |
| `retractViewingForDepartedMember` | **FERMÉ**, et mieux que demandé | #23599 a SUPPRIMÉ sa lecture : il n'y a plus d'`await` du tout, donc l'invariant écrit redevient littéralement vrai |
| `start` (`wasHere`) | **FERMÉ par décision** | reste LOCAL et synchrone, raison écrite sur place par #23599 |

**Ce qui reste ouvert, et sa polarité est la sûre.** À plus d'un nœud, un
appareil DISTANT qui s'inscrit dans la fenêtre échappe aux deux mécanismes — à
l'instantané de grappe parce qu'il lui est postérieur, à la carte locale parce
qu'il est ailleurs. Le `stop` part alors en trop, et le point se perd jusqu'au
prochain instantané. **Aucune lecture ne peut fermer cela** : une lecture répond
pour l'instant où elle part. C'est l'arbitrage que #23599 a instruit — un point
éteint à tort se contente de ne rien dire, un point allumé à tort AFFIRME qu'une
personne regarde — et il est désormais écrit à l'endroit où il s'applique.

Le second problème de fond que l'issue nommait — « rendre l'`isHere` de la fin
d'appartenance conscient de la grappe lui apprendrait qu'un regard subsiste
ailleurs **sans lui donner le moyen de le retirer** » — est résolu par la
suppression de cette lecture, pas par un ordre inter-nœuds. Le registre distant
reste périmé jusqu'à l'éviction de la room, qu'`endConversationMembership` fait
juste après ; la DIFFUSION, elle, n'en dépend plus.

### Ce que le lot livre

Les quatre invariants étaient **appliqués et non écrits, donc non gardés** : un
appelant de `retract` ajouté hors de la file, ou un verdict local capturé avant
l'`await`, rouvrait la fenêtre sans faire rougir personne.

- l'invariant est écrit **sur `retract`**, là où le prochain lecteur le
  cherchera, avec ses deux mécanismes et sa limite ;
- quatre témoins d'entrelacement, chacun tombant sous SA mutation.

### Une décision de harnais, et c'est la moitié du lot

**Un double de `fetchSockets` qui compose sa réponse à la RÉSOLUTION efface la
propriété qu'un témoin d'entrelacement cherche.** La réponse de l'adaptateur est
un INSTANTANÉ pris à l'appel ; un double qui la compose plus tard voit tout ce
qui s'est passé dans la fenêtre, si bien que la lecture de grappe sait déjà ce
que seule la carte locale peut savoir.

Mesuré : **trois des quatre témoins de ce lot ne tombaient sous AUCUNE de leurs
mutations** avant que leur harnais prenne son instantané à l'appel. Le double
partagé (`viewing-cluster-fixture.ts`) garde sa forme — elle est fidèle pour
tout témoin de VALEUR, où rien ne s'exécute entre l'appel et la résolution — et
porte désormais cette limite écrite ; le témoin d'entrelacement construit son
propre `gatedSnapshot` par-dessus.

### Alternatives rejetées

| alternative | pourquoi non |
|---|---|
| mettre `retractViewingForDepartedMember` sous `inOrder` | son contrat est de NE JAMAIS REJETER et son appelant a déjà commis son écriture ; et sans lecture, il n'a plus de fenêtre à protéger |
| un ordre inter-nœuds (`serverSideEmit`) pour éteindre le regard distant d'un membre parti | la diffusion ne dépend plus d'une lecture ; le registre distant meurt avec l'éviction de la room. Un ordre ajouterait un canal pour un état déjà condamné |
| capturer le verdict local avant l'`await` (par symétrie avec la lecture de grappe) | perd exactement le seul mécanisme qui ferme la fenêtre du second appareil local |
| un cliquet de TEXTE sur « tout appelant de `retract` est dans `inOrder` » | la propriété est comportementale et le témoin d'entrelacement la mesure ; un balayage de texte jugerait la forme de l'appel, pas son atomicité |

### Preuve

`services/gateway/src/socketio/handlers/__tests__/ConversationViewingHandler.interleaving-23687.test.ts`
— 4 témoins, et **chaque mutation fait tomber exactement le sien** :

| mutation | ce qui tombe |
|---|---|
| `stop` hors de la file `inOrder` | le témoin du MÊME socket |
| verdict local capturé AVANT l'`await` | le témoin de l'AUTRE socket |
| la fin d'appartenance relit la grappe | le témoin de l'extinction non coopérative |
| `wasHere` consulte la grappe | le témoin de `wasHere` local (et, collatéralement, celui de l'autre socket) |

Famille : #21081 (constat C8), #9052, #16654, #23598, #23599, #23600, #23700.
