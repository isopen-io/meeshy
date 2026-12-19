## Un repli « honnête en apparence » peut détruire plus que le silence (2026-11-29, #21061, instruit #20991)

Une lecture tombe après une écriture commise. La charge doit partir quand même —
sinon l'entrée de file hors ligne se perd, et avec elle le seul canal d'un pair
absent. Reste à décider **ce qu'on met dans le champ que la lecture devait
remplir**, et le réflexe est de poser une valeur neutre : `{ count: 0 }`,
`participantIds: []`, une carte vide.

**Ce réflexe est faux, et il est faux plus gravement que de ne rien envoyer.**

Mesuré sur `ReactionUpdateEvent.aggregation` : iOS CALE le nombre de lignes d'un
emoji sur l'agrégat servi (`ReactionLedger.calibrated`), et son discriminant est
`let served = aggregate.participantIds.map(Set.init)` — donc une liste **vide
mais NON NULLE** élague TOUTES les lignes attribuées à autrui. Le repli
« prudent » corrompait le cache de chaque lecteur, là où l'absence du champ fait
retomber le client sur un delta local parfaitement testé.

> **Une valeur neutre n'est pas un silence : c'est une AFFIRMATION dans le
> vocabulaire du destinataire.** `0` dit « il n'y en a plus », `[]` dit
> « personne », `{}` dit « rien ». Le silence, lui, se dit en n'écrivant pas la
> clé — et il n'existe que si le contrat le DÉCLARE.

La question à poser n'est donc pas « quelle valeur est la plus inoffensive ? »
mais **« que fait le consommateur de cette valeur-là ? »**, et elle se répond en
ouvrant son code, pas en raisonnant sur la sémantique du champ. Deux corollaires
mesurés dans le même lot :

- **Le client peut déjà déclarer le troisième état sans que personne l'ait
  prévu.** iOS et Android déclaraient `aggregation` optionnelle, chacun avec son
  chemin de delta ; le décodeur le plus STRICT était celui qui vit côté serveur.
  Relever les trois clients avant de toucher une forme (cycle 128) ne sert pas
  seulement à savoir ce qu'on casse : parfois cela AUTORISE le lot.
- **Et la jumelle du même geste peut répondre l'inverse.** Pour la réaction de
  PIÈCE JOINTE, `reactionSummary` absent fait `copy(reactionSummary = null)` sur
  Android : il EFFACE. Même famille, même verbe, même lot envisagé — et la forme
  dégradée y serait destructrice. **Un champ nullable au DÉCODEUR peut être
  autoritaire à l'APPLICATION**, et seule la lecture de l'applicateur le dit.

Le remède structurel existe déjà dans le dépôt, sous un autre nom : les trois
états du pont ✦ (`bridgeComputed(x)` / `bridgeComputed(null)` /
`bridgeNotComputed()`) et leur miroir Kotlin `BridgeAnnouncement`. **Quand un
champ a besoin de dire « je n'ai pas calculé », il lui faut trois états, et le
troisième n'existe que si on le NOMME.**
