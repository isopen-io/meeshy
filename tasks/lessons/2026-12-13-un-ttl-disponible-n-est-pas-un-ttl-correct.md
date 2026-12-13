## Un TTL disponible n'est pas un TTL correct, et une `Date` dégradée coûte plus qu'un `Set` détruit

**#23600, cycle 284.** Troisième lot de la famille qui partage un registre de
`Map` d'instance sur la grappe (#23598 la frappe, #23599 le regard).

### 1. La raison qui TOMBE n'est pas celle qui décide

Les deux aînés écartent un jeu de clés Redis par trois raisons, dont « un TTL
devrait s'aligner sur une péremption côté client ». Pour les partages de
position **cette objection tombe** : un partage porte un terme, `expiresAt`,
jusqu'à huit heures. La clé aurait pour une fois une durée de vie évidente.

Et c'est exactement le piège. La PREMIÈRE fin de vie que `LocationHandler`
existe pour couvrir est la mort du socket du partageur, dont son en-tête chiffre
le coût : « une épingle qui se présente comme vivante, figée sur la dernière
position connue, jusqu'à 8 heures ». Une clé qui survit à son nœud rejoue
précisément cette épingle, à chaque arrivant, pendant tout ce temps.

> **La forme qui a l'air la plus naturelle est celle qui réintroduit le défaut
> d'origine, par le chemin du rattrapage.** La question à poser à un substrat
> n'est pas « ai-je une échéance à poser ? » mais **« que VEUT DIRE une entrée
> qui survit au processus qui la connaissait ? »**.

Corollaire de méthode : quand on hérite d'une liste de raisons et qu'une d'elles
ne s'applique plus, la tentation est d'inverser la décision. Ici la raison qui
tombait était la plus FAIBLE des trois, et la plus forte n'avait pas encore été
écrite — il a fallu la chercher au lieu de compter les raisons restantes.

### 2. Ce qui ARRIVE en se faisant passer pour soi-même

#23599 a nommé le `Set` qui traverse `JSON.stringify` et arrive `{}` — présent,
tronqué, MUET. Celui de la `Date` est de la même famille et il est plus cher :

| forme écrite | ce qui arrive | ce que ça fait |
|---|---|---|
| `Set` | `{}` | l'ensemble est vide : on sert moins |
| `Date` | une CHAÎNE ISO | `now < entrée` compare une `Date` à une chaîne |

La comparaison **ne lève pas, ne prévient pas, et n'est pas permissive** :
l'opérateur relationnel convertit la `Date` en nombre et la chaîne ISO en `NaN`,
donc `now < expiresAt` est `false` pour **toute** entrée distante. Un filtre de
vivacité écrit dessus les élimine toutes, en silence, et le lot paraît livré —
avec ses témoins de forme verts, puisque la valeur a bien la forme attendue.

> **Un `Set` dégradé se voit à l'inspection ; une chaîne ISO a l'air d'une
> date.** Devant une donnée qui doit traverser `JSON.stringify`, la question
> n'est donc pas « quels types se PERDENT ? » mais **« quels types ARRIVENT en
> se faisant passer pour eux-mêmes ? »** — et ceux-là ne se trouvent pas en
> cherchant une valeur vide.

Seconde moitié, côté harnais : **un double de grappe qui ne SÉRIALISE pas est un
double de mono-nœud avec deux cartes.** Le fixture de #23599 rend les mêmes
objets à tous les nœuds — sans conséquence là-bas — et l'emprunter ici aurait
attesté le choix des épochs sans jamais prouver qu'il était nécessaire. Celui de
ce lot reproduit la réponse `FETCH_SOCKETS` pour les sockets des AUTRES nœuds
seulement, parce que la propriété qui compte est que **le nœud qui écrit ne voit
jamais le piège, seul son voisin le voit.**

### 3. Une extraction RELÂCHE les types que le site d'appel fournissait

Le budget de taille (#4426) a imposé de sortir le rattrapage du handler. Avant,
sa signature était `replayLiveLocationsTo(socket: Socket, …)` et son émission
était gouvernée par la carte d'événements de socket.io. Le port écrit pour
l'extraction déclarait `emit(event: string, data: unknown)` — une porte NON
typée, refusée par le cliquet `server-emit-door-sweep`, et il avait raison :

> **Une porte CONTOURNÉE est une régression distincte d'une porte relâchée, et
> celle d'un lot qui DÉMÉNAGE du code est la plus facile à écrire de bonne
> foi.** Un port minimal se mesure à ce qu'il INTERDIT (#22161), et un
> déménagement n'a aucune raison d'interdire moins que le site d'appel d'avant.

La même extraction a produit une JUMELLE — `toWireSession` dupliquée dans deux
fichiers — dont la dérive n'aurait fait rougir personne et aurait été découverte
par le lecteur DISTANT. Single-sitée dans le module qui possède la forme du fil.

### 4. Une consigne de suivi est une affirmation comme les autres

Le suivi de #23599 nommait ce lot en exigeant d'instruire `unproven` à part,
« un partage de position non rejoué n'ayant pas de pouls qui le rattrape dans
les deux secondes ». La MÉTHODE était juste — n'hérite pas l'arbitrage — et le
FAIT avancé pour l'exiger est faux deux fois : ce rattrapage n'émet rien de
négatif (donc une seule branche à arbitrer, pas deux), et le recours existe,
écrit dans la même fonction depuis #16745 (« un rejeu perdu se rattrape au
`live-update` suivant »).

> Les deux moitiés se vérifient SÉPARÉMENT. Un lot qui obéit à la consigne sans
> mesurer le fait qui la motive écrit une justification fausse — ce que le dépôt
> mesure comme plus cher que l'absence de justification.

### 5. Partager une LECTURE élargit le rayon des écritures restées locales

Ce lot rend visibles partout des entrées que **cinq écrivains par nœud** mettent
à jour. Un `location:live-stop` reçu par un nœud qui n'héberge pas le partage
diffuse bien la rétractation mais ne retire pas l'entrée de l'hôte : avant le
lot elle n'était rejouée qu'aux arrivants de l'hôte, elle l'est désormais à ceux
de tous (#23711, même famille que #16800).

> **La question à poser en fin de lot n'est pas seulement « qu'ai-je corrigé ? »
> mais « ce que je viens de rendre visible partout, qui le met à jour, et depuis
> où ? »** — quand la réponse est « un seul nœud », le rayon d'un défaut
> d'écriture vient de s'élargir avec la lecture. Écrit plutôt que découvert.
