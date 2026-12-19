## Filtrer une liste change tout ce qui la COMPARE à autre chose — et le second lecteur n'a souvent rien à voir avec la garde (#20983)

Un lot de sécurité a resserré une lecture d'audience : la liste des
participations d'un lecteur, filtrée de ses lignes BANNIES avant de servir la
pastille de reconnexion. La garde était juste, et la requête des conversations
qui suit ne demandait plus que les ids vivants.

*(Ce correctif-là a finalement été RETIRÉ du lot — la couche en aval suffisait,
et le cliquet de taille des suites a forcé la mesure qui l'a montré. Le piège
ci-dessous a donc été trouvé et évité plutôt que livré ; il ne se cherche pas
dans le dépôt. La leçon ne dépend pas de ce correctif.)*

Dix lignes plus bas, un détecteur d'ORPHELINES comparait la liste **non
filtrée** au résultat de cette requête :

```ts
const orphanConversationIds = participantRows      // ← la liste ENTIÈRE
  .map(p => p.conversationId)
  .filter(id => !liveConversationIds.has(id));     // ← issue de la liste FILTRÉE
```

Chaque conversation d'un lecteur banni y devenait une orpheline signalée au
journal de maintenance : une conversation qui existe parfaitement, annoncée comme
pointant dans le vide. Pas une fuite, pas une panne — un **faux signal durable**
dans un journal que personne ne confronte à la base.

**Pourquoi on ne le voit pas.** La relecture naturelle après un filtre est « mon
filtre est-il correct ? » — polarité, piège MongoDB du `null` contre le champ
absent, population visée. Toutes ces questions portent sur la garde. Le second
lecteur, lui, **n'avait rien à voir avec la garde** : c'était un signal
d'intégrité de données, écrit pour un autre problème, par quelqu'un d'autre, et
il ne devient faux que parce qu'il compare deux ensembles dont **un seul** vient
de se rétrécir.

> La question n'est pas *« ai-je bien filtré ? »* mais **« qui d'autre lit cette
> liste, et contre QUOI la compare-t-il ? »** — et elle se répond en cherchant
> les usages du nom qu'on vient de rétrécir (`grep` sur l'identifiant), jamais en
> relisant la garde.

C'est la forme, dans l'autre sens, de la leçon 275 du dépôt (« une protection se
mesure sur tout ce que la charge TRANSPORTE ») : là, on cherche ce qui part À
CÔTÉ de ce qu'on vient de garder ; ici, on cherche ce qui LIT ce qu'on vient de
rétrécir. Les deux se répondent en lisant les voisins ligne à ligne, et aucune
des deux ne se répond en relisant son propre correctif.

**Le signal le moins cher** : un filtre introduit un nouveau nom
(`liveParticipantRows` à côté de `participantRows`). Tant que les DEUX noms
vivent dans la même fonction, chaque usage de l'ancien est une décision à
prendre — servir la liste large ou la liste étroite — et aucune n'est le défaut
par défaut. Les énumérer est mécanique ; ne pas les énumérer laisse le compilateur
muet, puisque les deux ont le même type.
