## Le registre de frappe vit dans `socket.data`, et la dégradation est MONOTONE (2026-12-13, #23598)

### Contexte

Les deux `anotherIsTyping` de `StatusHandler` taisent un `typing:stop` tant
qu'un AUTRE appareil du même compte écrit encore — la pastille « écrit… » est un
signal par UTILISATEUR, et les pairs en rendent un par personne, jamais un par
appareil. Ils posaient leur question à `userSockets` et `activeTypers`, deux
`Map` d'INSTANCE : à deux passerelles, un second appareil connecté ailleurs est
invisible, donc le `typing:stop` du premier rétracte une pastille que le second
doit encore faire afficher.

Constat **C8 de l'audit de #21081**, consigné dans le doc-comment
d'`activeTypers` avec son issue de suivi. #21081 avait fait traverser
l'EXCLUSION (la loi des cercles, par des rooms personnelles au lieu de
`socket.id`) et laissé la SUPPRESSION derrière.

**Latent, pas mesuré** : la production ne déploie qu'une passerelle
(`container_name` fixe, aucun `replicas` — le compte de #21946 : N = 1). Il
s'ouvre quand #9232 monte la seconde.

### Décision

#### 1. Le registre vit dans `socket.data`, pas dans un jeu de clés Redis

`SOCKET_TYPING` (`socketio/typingDeviceRegistry.ts`), lu par une lecture bornée
de `ROOMS.user(clé)` via `fetchSockets()`.

- Le précédent est dans le dépôt : `disconnectSession.ts` lit déjà
  `socket.data?.[SOCKET_SESSION_ID]` sur les sockets rendues par `fetchSockets()`
  de la room personnelle.
- **L'état MEURT AVEC LA SOCKET** : un jeu de clés à durée de vie fuirait sur un
  nœud qui tombe, et son TTL devrait s'aligner sur la péremption de 15 s des
  trois clients. Une socket disparue n'est plus rendue par l'adaptateur : la
  propriété est structurelle, pas réglée.
- Aucun espace de noms neuf, donc aucune collision à arbitrer (#5102).

La room interrogée est la **PERSONNELLE**, jamais celle de la conversation :
dans le salon global, l'appartenance EST la population.

#### 2. Le registre est un TABLEAU — contrainte de TRANSPORT, mesurée

`@socket.io/redis-adapter@8.3.0` répond à `FETCH_SOCKETS` par
`JSON.stringify({ id, handshake, rooms: [...socket.rooms], data: socket.data })`.
`socket.data` traverse donc la grappe, **et il traverse `JSON.stringify`** : un
`Set` y arrive `{}` — présent, tronqué, muet.

Sa jumelle `SOCKET_REACHABILITY` (`socketReachability.ts`) en stocke un
correctement, parce que `liveSocketsOf` ne lit que le namespace local. **La forme
sérialisable d'une donnée de `socket.data` dépend de qui la LIT.** Un témoin sur
deux instances et un `redis-server` réel garde cette raison
(`StatusHandler.crossNodeTypingData-23598.test.ts`).

Rien de neuf ne fuit par ce transport : la réponse porte déjà `rooms`, donc
`conversation:<id>` pour chaque room rejointe.

#### 3. La carte d'instance RESTE, et elle décide d'abord

| ce qu'on sait | verdict | avant le lot |
|---|---|---|
| une socket LOCALE frappe | taire | identique — aucune E/S |
| la grappe PROUVE qu'une distante frappe | taire | **le défaut** |
| la grappe PROUVE que non | rétracter | identique |
| la grappe n'a rien prouvé | rétracter | identique |

Deux exemplaires de la même information dans un dépôt dont la règle est « UNE
source de vérité » — et c'est délibéré : la carte est le seul des deux savoirs
qu'une indisponibilité de Redis ne retire pas. La fondre aurait régressé le cas
mono-nœud sur panne, c'est-à-dire la seule topologie déployée. Ce qui rend la
dualité tenable est qu'**un SEUL site écrit les deux exemplaires**
(`_trackTyping` / `_untrackTyping`), donc leur divergence est structurellement
impossible.

#### 4. `unproven` RÉTRACTE — arbitrage inverse de `_typingAudienceVerdict`

Fail-OPEN ici, fail-CLOSED deux lignes plus bas, et les deux sont justes : là-bas
une CONFIDENTIALITÉ (loi des cercles, #14107 MSG-05) dont le pire cas n'est pas
borné ; ici une UX dont le pire cas est une pastille fantôme que les trois
clients périment en 15 s.

#### 5. La socket qui part vide son registre AVANT la boucle

Pendant `disconnecting`, la socket est encore dans ses rooms et son sac porte
encore sa frappe. Deux appareils du même compte qui partent ensemble se
verraient frapper l'un l'autre et se tairaient tous les deux — un symptôme NEUF
que le lot aurait introduit. S'exclure soi-même de la lecture n'y suffit pas :
c'est le pair qui nous lit. D'où le quatrième paramètre de
`handleSocketDisconnecting`, facultatif parce qu'il ne garde que ce cas.

### Alternatives rejetées

- **Un jeu de clés Redis `typing:<userId>:<conversationId>` à TTL.** Rejeté :
  fuite sur un nœud qui tombe, TTL à aligner sur la péremption des clients, et
  un espace de noms de plus. Le gain — indépendance des fenêtres de
  `fetchSockets` (#21507) — ne paie pas ce prix sur une garde d'UX.
- **Retirer `activeTypers` au profit de la seule lecture de grappe.** Rejeté :
  voir la décision 3. C'est la forme la plus propre et la moins disponible.
- **Un `&` de `ConversationRoomIO` et du port de frappe.** Rejeté : l'intersection
  fait de `in()` une surcharge dont le premier membre perd `data`.
  `TypingDeviceIO` est un SUR-ENSEMBLE, et `StatusHandler` n'a qu'une porte.
- **`data` optionnel dans le port.** Rejeté : un double qui l'omet rend « aucun
  autre appareil ne frappe », donc la rétraction, donc un témoin VERT sur une
  garde inerte. Question de #22161 : *qu'est-ce que ce type INTERDIT, et à qui ?*

### Conséquences

- Une lecture par `typing:stop`, et **UNE par départ** quel que soit le nombre
  de pastilles à rétracter (`peerCache`). Zéro quand un appareil local frappe.
- Le chemin paie déjà un `fetchSockets` deux lignes plus bas
  (`_typingAudienceVerdict`), sur un ensemble plus grand.
- Échéance de 1 s, même raison qu'`OCCUPANT_READ_DEADLINE_MS` : la lecture ne
  rejette pas, elle PEND. La constante est redéclarée — l'égalité des deux
  patiences est une coïncidence de mesure, pas un invariant.
- **La famille n'est pas close** : #23599 (le registre des regards) et #23600
  (la carte des partages en direct) sont de la même forme et peuvent s'adosser à
  ce module, mais **pas sans instruire leur propre arbitrage d'`unproven`** —
  celui-ci vaut parce que le pire cas est borné par les clients, ce qu'un partage
  de position non rejoué n'a pas.

Journal : `tasks/realtime-sync-audit-2026-12-13-cycle282-23598.md`.
Leçon : `tasks/lessons/une-source-de-verite-unique-ne-tranche-pas-une-question-de-disponibilite.md`.
