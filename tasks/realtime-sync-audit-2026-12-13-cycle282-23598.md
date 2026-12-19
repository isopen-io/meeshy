# Cycle 282 — la suppression multi-appareil de la frappe traverse les nœuds (#23598)

## Le défaut, et pourquoi il était LATENT

Les deux `anotherIsTyping` de `StatusHandler` taisent un `typing:stop` tant
qu'un AUTRE appareil du même compte écrit encore — la pastille « écrit… » est
un signal par UTILISATEUR, et les pairs en rendent un par personne, pas un par
appareil. Ils posaient leur question à `userSockets` et `activeTypers`, deux
`Map` d'INSTANCE : à deux passerelles, un second appareil connecté ailleurs est
invisible, donc le `typing:stop` du premier rétracte une pastille que le second
doit encore faire afficher.

Le constat n'est pas neuf : c'est **C8 de l'audit de #21081**, consigné dans le
doc-comment d'`activeTypers` avec son issue de suivi. #21081 avait fait
traverser l'**exclusion** (la loi des cercles, par des rooms personnelles au
lieu de `socket.id`) et laissé la **suppression** derrière — deux propriétés du
même chemin, dont une seule avait été portée.

La production ne déploie qu'une passerelle (`container_name` fixe, aucun
`replicas` — le compte de #21946 : **N = 1**), donc le défaut est armé, pas
mesuré. Il s'ouvre le jour où #9232 monte la seconde.

## Le mécanisme, et les trois raisons de ne PAS prendre Redis

`socket.data` + lecture BORNÉE de `ROOMS.user(clé)` par `fetchSockets()`.

1. **Le précédent est dans le dépôt** : `disconnectSession.ts` lit déjà
   `socket.data?.[SOCKET_SESSION_ID]` sur les sockets rendues par
   `fetchSockets()` de la room personnelle. Même question, même porte.
2. **L'état MEURT AVEC LA SOCKET.** Un jeu de clés Redis à durée de vie fuit
   sur un nœud qui tombe : il faudrait aligner ce TTL sur la péremption de 15 s
   des trois clients, et une pastille fantôme survivrait au nœud qui l'a posée.
   Ici une socket disparue n'est plus rendue par l'adaptateur, donc elle ne
   frappe plus — la propriété est STRUCTURELLE, pas réglée.
3. **Aucun espace de noms neuf**, donc aucune collision à arbitrer (#5102).

La room interrogée est la **PERSONNELLE**, jamais celle de la conversation :
dans le salon global, l'appartenance EST la population, alors que les appareils
d'un compte se comptent sur une main.

## Ce que le lot a MESURÉ, et qui décidait du design

**La prémisse se vérifie dans l'adaptateur, pas dans la documentation.**
`@socket.io/redis-adapter@8.3.0` (`dist/index.js`) répond à `FETCH_SOCKETS` par

```js
JSON.stringify({ id, handshake, rooms: [...socket.rooms], data: socket.data })
```

Trois conséquences, et chacune a changé le code :

- **`socket.data` traverse bien la grappe** — c'est ce qui rend le lot possible,
  et un témoin sur deux instances et un `redis-server` réel le prouve, parce
  qu'un double rendrait ce qu'on lui demande (la forme exacte du défaut de
  #21081 : une exclusion qui ne traversait pas, sous des témoins verts).
- **Il traverse `JSON.stringify`, donc un `Set` y arrive `{}`** : PRÉSENT,
  tronqué et MUET. Le registre est un TABLEAU, et il l'est pour cette seule
  raison. Mesuré sur un Redis réel, pas déduit.
- **Rien de neuf ne fuit par ce transport** : la réponse porte déjà `rooms`,
  donc `conversation:<id>` pour chaque room rejointe. Les identifiants de
  conversation d'une socket voyagent entre nœuds depuis que l'adaptateur est
  câblé ; ce lot y ajoute lesquelles sont en cours de frappe.

> **La forme sérialisable d'une donnée de `socket.data` dépend de qui la LIT,
> pas de qui l'écrit.** Sa JUMELLE du dépôt est ce qui rend le piège
> vraisemblable : `SOCKET_REACHABILITY` (`socketReachability.ts`) stocke un
> `ReadonlySet` dans ce même sac — correctement, parce que `liveSocketsOf` ne
> lit que le namespace local. Les deux registres sont voisins, écrits dans le
> même style, et l'un ne peut pas copier la forme de l'autre.

Un témoin garde cette raison plutôt que ce comportement : il écrit un `Set`
dans le sac d'une socket du nœud B, le relit depuis A, et constate `{}`. C'est
lui qui rougira le jour où quelqu'un « simplifiera » le tableau en `Set`.

## La composition, qui est l'essentiel — et elle est MONOTONE

| ce qu'on sait | verdict | ce que ça valait AVANT le lot |
|---|---|---|
| une socket LOCALE frappe | taire | identique — aucune E/S |
| la grappe PROUVE qu'une distante frappe | taire | **le défaut** : on rétractait |
| la grappe PROUVE que non | rétracter | identique |
| la grappe n'a rien prouvé | rétracter | identique |

**Le savoir LOCAL est interrogé D'ABORD, et pas par économie** : c'est le seul
des deux qu'une indisponibilité de Redis ne retire pas. Un lot qui aurait
remplacé la carte d'instance par la lecture de grappe — UNE source de vérité au
lieu de deux, ce que le dépôt préfère d'ordinaire — aurait **RÉGRESSÉ le cas
mono-nœud sur panne Redis**, c'est-à-dire la seule topologie déployée.

> **« Une seule source de vérité » est une règle de MAINTENABILITÉ, et elle ne
> tranche pas une question de DISPONIBILITÉ.** Quand deux savoirs répondent à la
> même question avec des modes de panne différents, les fondre choisit le mode
> de panne du plus fragile. Ce qui rend la dualité acceptable ici est qu'un
> SEUL site écrit les deux exemplaires (`_trackTyping`), donc leur divergence
> est structurellement impossible.

**Et l'arbitrage d'`unproven` est l'INVERSE de celui de
`_typingAudienceVerdict`**, fail-CLOSED sur la même ligne. Les deux sont justes
parce qu'ils ne gardent pas la même chose : là-bas une CONFIDENTIALITÉ (loi des
cercles, #14107 MSG-05) dont le pire cas n'est pas borné ; ici une UX dont le
pire cas est une pastille fantôme que les trois clients périment en 15 s. Taire
un `stop` sur la foi d'une panne, ce serait choisir le symptôme non borné.

## Un symptôme NEUF que le lot a dû fermer lui-même

Pendant `disconnecting`, la socket est encore dans ses rooms et son sac porte
encore sa frappe — c'est précisément pourquoi la rétraction vit là et non dans
`disconnect`. **Deux appareils du même compte qui partent EN MÊME TEMPS se
verraient donc frapper l'un l'autre, et se tairaient tous les deux.** Une
pastille fantôme bornée à 15 s, mais un symptôme que le lot aurait INTRODUIT.

S'exclure soi-même de la lecture (`exceptSocketId`) n'y suffit pas : **c'est le
pair qui nous lit.** Le registre de la socket qui part se vide donc AVANT la
boucle, et le gestionnaire reçoit pour cela la socket en quatrième paramètre.

> **Une garde qui rend un verdict plus riche hérite des cas que son ancienne
> pauvreté rendait impossibles.** « On rétractait toujours » n'avait pas de cas
> d'interblocage ; « on se tait quand un pair frappe » en a un dès que deux
> pairs se lisent mutuellement dans un état transitoire. La question à poser à
> tout verdict neuf est : *deux instances de ce verdict peuvent-elles se
> répondre l'une à l'autre ?*

## Le coût, et ce qui le borne

- **Une lecture par `typing:stop`**, et **UNE pour tout un départ** quel que
  soit le nombre de pastilles à rétracter (`peerCache`) — sans ce partage,
  poser la garde sur le chemin de déconnexion en aurait fait le plus cher du
  module.
- **Zéro lecture quand un appareil local frappe** : le savoir qui coûte le
  moins est aussi celui qui décide en premier.
- Le chemin paie DÉJÀ un `fetchSockets` deux lignes plus bas
  (`_typingAudienceVerdict` → `conversationRoomOccupantKeys`), sur un ensemble
  plus grand.
- **Échéance de 1 s**, même raison et même mesure qu'`OCCUPANT_READ_DEADLINE_MS` :
  `fetchSockets()` attend un `PUBSUB NUMSUB` sur un client posé avec
  `maxRetriesPerRequest: null`, donc une commande émise connexion coupée est
  mise en file INDÉFINIMENT — elle ne rejette pas, donc aucun `catch` ne la
  voit, donc la promesse ne settle pas. La constante est redéclarée plutôt
  qu'importée : l'égalité des deux patiences est une coïncidence de mesure, pas
  un invariant.

## Le port, et ce qu'il INTERDIT

`TypingDeviceSocket` déclare `data` **REQUIS** (`unknown` ne le rend pas
facultatif). Un port qui l'aurait déclaré optionnel laisserait un double
l'omettre, et l'omission rend « aucun autre appareil ne frappe » — c'est-à-dire
la RÉTRACTION, donc un **témoin VERT sur une garde inerte**. C'est la question
de #22161 posée à ce port : non pas « nomme-t-il ce qu'il emploie ? » mais
**« qu'est-ce qu'il INTERDIT, et à qui ? »**.

`TypingDeviceIO` est un SUR-ENSEMBLE de `ConversationRoomIO`, pas une
intersection : `StatusHandler` n'a donc qu'UNE porte à câbler, là où un `&` des
deux ports aurait fait de `in()` une surcharge dont le premier membre perd
`data`.

## Deux pièges de harnais, payés en écrivant les témoins

- **`validateSocketEvent(schema, data)` prend DEUX arguments**, et un double
  écrit `(_s, _e, data) => …` rend `data` `undefined`. Conséquence : tout
  `handleTypingStart` sortait sur son `catch`, donc rien n'était suivi, donc le
  témoin du défaut passait au VERT **sans que la garde soit exercée** — une
  rétraction absente parce que rien n'avait jamais été diffusé. Seul le témoin
  de CONTRÔLE a montré l'anomalie.
- **Les émetteurs d'un double de socket se DÉDOUBLONNENT.** `makeSocket` pose
  `to: jest.fn().mockReturnValue(op)` — UN objet pour tous les appels — donc
  `to.mock.results` rend N fois le même `emit`, dont les appels se cumulent. Un
  relevé qui itère les résultats compte chaque émission autant de fois que
  `to()` a été appelée : mesuré 2 pour une rétraction unique. Le sens HAUT fait
  échouer un témoin juste ; le sens BAS en validerait un faux.

> Les deux ont la même forme : **un harnais qui se trompe rend un verdict, pas
> une erreur.** Le premier s'est manifesté par un vert, le second par un rouge,
> et c'est le vert qui a coûté une passe.

## Gates

- `npx tsc --noEmit` (passerelle, arbre fusionné avec `dev`) : **0**.
- `src/socketio/` : **258 suites, 3 616 témoins verts**.
- Les trois suites du lot : **25 témoins verts**.
- **RED prouvé** : la lecture de grappe coupée, **3 témoins tombent** (le
  défaut, et le partage de lecture) ; les témoins de contrôle et les deux
  chemins de dégradation **restent verts** — ce qui EST l'énoncé de
  monotonicité, pas une faiblesse du jeu.
- Voie de parité passerelle : **129/132 suites, 2 402/2 406 témoins**. Les 4
  rouges sont les suites HEIC que `CLAUDE.md` nomme — `heif-convert` ABSENT du
  conteneur, présent en CI (discriminant rejoué : `heif-convert`, `avifenc`,
  `jpegtran` absents ; `ffmpeg`, `redis-server` présents).

## Ce qui reste, nommé

La famille de #23598 compte **trois** membres, et ce lot en solde UN :

- **#23599** — `ConversationViewingHandler.bySocket` / `byConversation` :
  `viewersOf` et `isHere` ne connaissent que les regards de CE processus.
- **#23600** — `LocationHandler.sessions` : `replayLiveLocationsTo` ne parcourt
  que la carte locale, donc un pair qui ouvre le fil ne voit pas un partage
  pourtant vivant, hébergé ailleurs.

Les deux sont de la même forme et peuvent s'adosser à `typingDeviceRegistry.ts`
— mais **pas sans instruire leur propre arbitrage d'`unproven`** : celui de ce
lot vaut parce que le pire cas est borné par les clients. Un partage de position
qu'on omet de rejouer n'a aucun filet équivalent, donc son verdict de panne est
une question à poser, pas à recopier.
