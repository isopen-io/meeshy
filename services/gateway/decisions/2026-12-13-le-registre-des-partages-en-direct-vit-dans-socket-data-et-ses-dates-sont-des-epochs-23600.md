## Le registre des partages en direct vit dans `socket.data`, et ses dates sont des épochs (#23600)

**Date** : 2026-12-13 · **Lot** : #23600 · **Famille** : #23598 (frappe), #23599 (regard) · **Constat** : C8 de l'audit de #21081

### Le défaut

`LocationHandler.sessions` est une `Map` d'INSTANCE. `replayLiveLocationsTo` ne
la parcourait qu'elle — et c'est **le seul rattrapage qui existe**,
`location:live-started` n'ayant pas de variante « instantané ». À deux nœuds, un
pair qui ouvre le fil ne voit donc aucun partage hébergé ailleurs, jusqu'au
`live-update` suivant de son porteur.

Omission, pas fuite. À un nœud la carte EST la vérité, ce que le dépôt déploie
(N = 1, le compte de #21946) : **latent, pas mesuré**.

### Ce qui est décidé

Le registre est MIROITÉ dans `socket.data` de la socket qui héberge le partage,
réduit aux huit champs que le rattrapage SERT. Le rattrapage lit la room de la
conversation, bornée, et fait l'**UNION** de son savoir local et de la lecture
prouvée.

#### 1. `socket.data`, et non un jeu de clés Redis — ici la raison est l'invariant de la feature

Les trois raisons de ses aînés tiennent (précédent dans le dépôt, l'état meurt
avec la socket, aucun espace de noms neuf). Mais un partage porte un terme
(`expiresAt`, jusqu'à huit heures), donc une clé Redis aurait pour une fois une
durée de vie ÉVIDENTE à poser — **et c'est exactement le piège**.

La PREMIÈRE fin de vie que ce handler existe pour couvrir est la mort du socket
du partageur, dont l'en-tête chiffre le coût : « une épingle qui se présente
comme vivante, figée sur la dernière position connue, jusqu'à **8 heures** ».
Une clé qui survit à son nœud rejoue cette épingle à chaque arrivant pendant
tout ce temps.

> **La forme qui a l'air la plus naturelle est celle qui réintroduit le défaut
> d'origine, par le chemin du rattrapage.** Un TTL disponible n'est pas un TTL
> correct : la question n'est pas « ai-je une échéance à poser ? » mais « que
> veut dire une entrée qui survit au processus qui la connaissait ? ».

#### 2. Les dates sont des ÉPOCHS, et c'est un piège PIRE que celui du `Set`

#23599 a nommé le `Set` qui traverse `JSON.stringify` en `{}` — présent,
tronqué, muet. Celui de la `Date` est de la même famille et il est plus cher :

| forme écrite | ce qui arrive | ce que ça fait |
|---|---|---|
| `Set` | `{}` | l'ensemble est vide : on sert moins |
| `Date` | une CHAÎNE ISO | `now < entrée` compare une `Date` à une chaîne |

Et cette comparaison **ne lève pas, ne prévient pas, et n'est pas permissive** :
un opérateur relationnel convertit la `Date` en nombre et la chaîne ISO en
`NaN`, donc `now < expiresAt` est `false` pour **toute** entrée distante. Le
filtre de vivacité les élimine toutes, en silence, et le lot paraît livré.

> **Un `Set` dégradé se voit à l'inspection ; une chaîne ISO a l'air d'une
> date.** C'est la forme qu'un contrôle de forme laisse passer, et c'est
> pourquoi la dégradation d'une `Date` coûte plus que la destruction d'un `Set`.

Prouvé contre un vrai `redis-server` et deux instances Socket.IO
(`live-location-cross-instance-23600.test.ts`), parce qu'aucun double de
mono-nœud ne peut rendre ce verdict : **le nœud qui écrit ne voit jamais le
piège, seul son voisin le voit.**

#### 3. `blockRelated` NE VOYAGE PAS, mais UNE COORDONNÉE voyage

Le sac ne porte que ce que le rattrapage sert. L'ensemble du blocage lui est
inutile — le rattrapage se filtre sur l'ensemble bidirectionnel de l'ARRIVANT —
et le transporter mettrait sur le fil de la grappe la liste des comptes qu'un
utilisateur a bloqués, pour rien.

En revanche **une coordonnée voyage, et c'est NEUF**. Les deux aînés écrivent
que « rien de neuf ne FUIT par ce transport : la réponse porte déjà `rooms` » ;
**recopier cette phrase ici serait faux.** Ce qui est vrai à sa place : le sac
ne quitte jamais la passerelle, et la position d'un partageur est de toute façon
déjà diffusée en clair à sa room à chaque point. Ce que le lot élargit est
l'endroit où une coordonnée peut être LUE PAR ACCIDENT — tout appelant de
`fetchSockets()` reçoit les sacs ENTIERS, pas la clé qu'il demande. Les quatre
familles qui les lisent n'en journalisent aucune ; un lot qui s'y mettrait
ouvrirait cette porte-là.

#### 4. `unproven` fail-OPEN, et l'arbitrage ne s'emprunte pas

Le suivi qui a ouvert ce lot posait la condition de ne pas hériter l'arbitrage
de #23598. Elle était juste à poser, et **l'inquiétude se mesure fausse** :

| ce qu'un doute peut produire | frappe (#23598) | regard (#23599) | ici |
|---|---|---|---|
| taire | pastille fantôme, périmée en 15 s | point allumé pour toujours | — |
| rétracter | pastille perdue | point perdu, rendu en 2 s | — |
| servir moins | — | — | l'OMISSION d'avant le lot |

La troisième colonne n'a qu'UNE ligne, et c'est ce qui la rend facile : **ce
rattrapage n'émet rien de négatif.** Il allume des épingles, n'en retire aucune,
et chaque candidate passe ensuite le filtre de blocage individuellement. Il n'y
a pas deux branches à arbitrer. Et le rejeu perdu n'est pas sans recours, contre
ce que le suivi craignait : l'en-tête l'écrit déjà pour son fail-closed de
blocage — « un rejeu perdu se rattrape au `live-update` suivant », qui part à la
room ENTIÈRE.

#### 5. Ce que la lecture coûte, mesuré dans l'adaptateur

Elle remplace un filtre de carte GRATUIT, sur un chemin que chaque
`conversation:join` emprunte. `@socket.io/redis-adapter@8.3.0` sort de
`fetchSockets` par `const numSub = await this.serverCount(); if (numSub <= 1)
return localSockets;` : **à N = 1, un seul `PUBSUB NUMSUB` et aucune charge
utile de grappe.** À N ≥ 2, la réponse porte les sacs des sockets de la room —
le prix que `clusterViewersOf` paie déjà à chaque ouverture d'écran, et
précisément la topologie où le défaut existe.

### Alternatives rejetées

| alternative | pourquoi non |
|---|---|
| une clé Redis par partage, TTL = `expiresAt` | § 1 : elle survit au nœud mort, donc rejoue pendant 8 h l'épingle que le handler existe pour retirer |
| une room dédiée aux partageurs, pour une réponse plus petite | un SECOND état à synchroniser avec les cinq fins de vie, pour une optimisation nulle à N = 1 ; le sac est déjà nécessaire pour la charge |
| `serverSideEmit` : demander, et laisser chaque hôte rejouer | la coordonnée ne traverserait plus les sacs — mais l'hôte aurait besoin de l'ensemble de blocage de l'ARRIVANT, donc N lectures au lieu d'une, et c'est un mécanisme sans précédent dans le dépôt |
| garder l'early-out local « rien à rejouer, on sort » | c'est LUI le défaut : il sortait avant d'avoir regardé les autres nœuds |
| réemployer `conversationRoomOccupantKeys` | il rend `unproven` devant une socket innommable, parce que sa liste est une EXCLUSION ; celle-ci est une INCLUSION (#23599, § 1) |

### Ce qui reste, nommé

- **#23711** — l'ÉCRITURE reste par nœud, et ce lot ÉLARGIT le rayon d'un
  défaut qui existait déjà : un `location:live-stop` émis depuis un appareil
  hébergé par un autre nœud que le partage diffuse bien `stopped` (les clients
  retirent l'épingle) mais ne retire pas l'entrée de l'hôte, qui la rejouait
  donc aux arrivants de SON nœud et les rejoue désormais à ceux de tous. Même
  famille que #16800 (le canal partagé de la coupure), même borne (le terme).
- **#23692** reste ouverte, par décision mesurée (l'énumération des
  conversations candidates à l'instantané de reconnexion).

### Preuve

- `npx tsc --noEmit` : 0.
- 19 suites / 214 témoins verts sur la famille de la position et les quatre
  gates de taille.
- **27 témoins neufs** : 11 sur le module, 12 inter-nœuds sur le handler, 4 sur
  deux instances Socket.IO INDÉPENDANTES et un `redis-server` RÉEL.
- **ROUGE PROUVÉ, trois fois.** Registre remis par processus ⇒ les 3 témoins de
  valeur inter-nœuds tombent, les 9 qui attestent le comportement d'AVANT
  restent verts (c'est leur rôle). Dates écrites telles quelles ⇒ 4 tombent,
  dont le miroir. Filtre de vivacité retiré ⇒ le témoin de la CLÔTURE tombe
  SEUL, ce qui prouve qu'il n'est pas une décoration.
- `LocationHandler.ts` : **996 lignes contre 999 avant le lot** (#4426, règle 3).
