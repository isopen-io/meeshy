## Le registre des regards vit dans `socket.data`, et l'innommable y est ABSENT (2026-12-13, #23599)

### Contexte

`ConversationViewingHandler.bySocket` / `byConversation` sont des `Map`
d'INSTANCE. Les deux questions du handler y étaient posées, donc à un seul
nœud :

- `viewersOf(c)` — QUI regarde. Elle alimente `viewing:snapshot`
  (`alreadyHere`), la seule chose qui apprend à un pair qui ouvre son écran que
  quelqu'un est déjà là.
- `isHere(u, c)` — ce compte regarde-t-il encore, depuis un de ses appareils.
  Elle décide si une fermeture d'écran rétracte le point ou se tait, et elle est
  lue en plus par la SONDE `isViewingAnyConversation`.

Constat **C8 de l'audit de #21081**, consigné dans le doc-comment de
`bySocket` avec son issue de suivi. #21081 avait fait traverser l'EXCLUSION (la
loi des cercles, par des rooms personnelles) et laissé le REGISTRE derrière —
son commentaire le disait, précisément pour que la phrase « le filtre couvre la
grappe » ne couvre pas par contagion ce qu'elle ne dit pas.

**Latent, pas mesuré** : la production ne déploie qu'une passerelle
(`container_name` fixe, aucun `replicas` — le compte de #21946 : N = 1). Il
s'ouvre quand #9232 monte la seconde.

**Et la sonde n'avait pas trois lecteurs mais CINQ** — `phoneCallDeps`,
`phoneReachabilityDeps`, `localTimeDeps`, `sleepDeps`, `batteryDeps`. Le
doc-comment de #21127 en nommait trois, « mesuré ». Les cinq convergent vers un
seul consommateur réel, `batteryContextReaderOf`, ce qui est ce qui rend le
portage de la sonde tenable — mais la phrase comptait des sites d'import, et
elle en comptait trop peu (leçon 261 : une énumération porte deux affirmations,
et c'est la seconde que personne ne vérifie).

### Décision

#### 1. Le registre vit dans `socket.data`, pas dans un jeu de clés Redis

`SOCKET_VIEWING` (`socketio/viewingDeviceRegistry.ts`). Même arbitrage, mêmes
trois raisons que son jumeau de la frappe (#23598) : le précédent est dans le
dépôt (`disconnectSession.ts`, `socketReachability.ts`), l'état MEURT AVEC LA
SOCKET — donc aucun TTL à aligner, aucune fuite sur un nœud qui tombe — et aucun
espace de noms neuf à allouer (#5102).

#### 2. Deux lectures, deux rooms, choisies par la question

| question | room interrogée | pourquoi celle-là |
|---|---|---|
| QUI regarde `c` | `ROOMS.conversation(c)` | c'est l'ensemble des destinataires de l'annonce ; qui n'y est pas ne reçoit rien |
| un de MES appareils regarde-t-il encore | `ROOMS.user(clé)` | la plus petite room qui réponde — et dans le salon global, la room de conversation contient à peu près toute la grappe (#21124) |

**Une seule lecture par geste.** `viewing:start` en paie UNE, qui sert
l'instantané ET « ce compte regardait-il déjà ? » : deux questions, un savoir,
pris au même instant. Un départ qui referme N écrans en paie UNE, pas N.

#### 3. L'identité se lit dans les ROOMS, jamais dans le sac

Le sac ne porte que des identifiants de conversation ; le lecteur est nommé par
`personalRoomKeyOf`. C'est la règle de `conversationRoomOccupants` et sa raison
vaut mot pour mot : la clé d'un invité de lien est son `Participant.id`, jamais
la valeur de son `X-Session-Token`, que `socket.data` ferait voyager entre les
nœuds.

#### 4. Le registre est un TABLEAU — contrainte de TRANSPORT, mesurée

`@socket.io/redis-adapter@8.3.0` répond à `FETCH_SOCKETS` par
`JSON.stringify({ id, handshake, rooms: [...socket.rooms], data: socket.data })`.
Un `Set` y arrive `{}` : présent, tronqué, MUET. Sa jumelle
`SOCKET_REACHABILITY` en stocke un correctement, parce que `liveSocketsOf` ne
lit que le namespace local — **la forme sérialisable d'une donnée de
`socket.data` dépend de qui la LIT, pas de qui l'écrit.** Un témoin sur deux
instances et un `redis-server` réel garde cette raison, et il prouve les DEUX
moitiés : muet au nœud voisin, intact chez celui qui l'écrit.

#### 5. L'INNOMMABLE est ABSENT du résultat — l'arbitrage INVERSE du voisin

`conversationRoomOccupantKeys` rend `unproven` devant une socket sans room
personnelle lisible ; `clusterViewersOf` la SAUTE. Les deux sont justes parce
que les deux listes n'ont pas le même sens : là-bas une EXCLUSION, dont un
membre innommable est une fuite (« aucune `except` ne peut l'atteindre ») ; ici
une INCLUSION, dont un membre innommable est un point « ici » qui ne s'allume
pas.

> La question à poser à un verdict emprunté à un module voisin n'est pas « quel
> verdict rend-il ? » mais **« sa liste dit-elle qui RECEVRA ou qui ne recevra
> PAS ? »** — c'est le sens de la liste qui décide du sens de l'échec.

#### 6. La carte d'instance RESTE, et elle décide d'abord

| ce qu'on sait | verdict | avant le lot |
|---|---|---|
| un appareil LOCAL regarde | taire la rétractation / nommer | identique — aucune E/S |
| la grappe PROUVE qu'un appareil distant regarde | taire / nommer | **le défaut** |
| la grappe PROUVE que non | rétracter / ne pas nommer | identique |
| la grappe n'a rien prouvé | rétracter / ne pas nommer | identique |

Deux exemplaires du même savoir dans un dépôt dont la règle est « UNE source de
vérité », et c'est délibéré : la carte est le seul des deux qu'une
indisponibilité de Redis ne retire pas. La fondre aurait régressé le cas
mono-nœud sur panne, c'est-à-dire la seule topologie déployée. Ce qui rend la
dualité tenable est qu'**un SEUL site écrit les deux exemplaires** (`track` /
`untrack`), donc leur divergence est structurellement impossible.

**La dégradation est donc MONOTONE** : un `unproven` rend exactement le verdict
d'avant le lot, jamais moins. Deux témoins de la suite inter-nœuds l'attestent,
et ils RESTENT VERTS sous la mutation qui remet le registre par processus —
c'est leur rôle.

#### 7. `unproven` RÉTRACTE — fail-OPEN, l'inverse de `blockRelatedOf`

Deux cents lignes plus haut dans le même fichier, `blockRelatedOf` se TAIT sur
un doute, et les deux sont justes parce qu'ils ne gardent pas la même chose :
là-bas une CONFIDENTIALITÉ (la liste NOMINATIVE des présents), dont le pire cas
n'est pas borné ; ici une UX, dont le pire cas est un point « ici » resté
allumé chez un pair.

**Et l'arbitrage diffère de celui de #23598 par sa JUSTIFICATION, pas par sa
valeur** — la décision de #23598 demandait précisément de l'instruire à part.
Là-bas le pire cas est borné par les clients, qui périment une pastille
« écrit… » en 15 s. **Ici rien ne le périme** : aucun client n'expire un point
de présence de lui-même. Le symptôme non borné n'est donc pas celui qu'on
croirait par analogie — c'est le point LAISSÉ allumé, sans recours, et c'est
pour cela que `unproven` rétracte. Un point rétracté en trop se rallume au
prochain `viewing:activity` de son porteur, dans les deux secondes.

#### 8. La socket qui pose la question est EXCLUE, et c'est un ENSEMBLE

Sans cette exclusion, deux appareils du même compte qui partent ensemble se
verraient regarder l'un l'autre et se tairaient tous les deux : un point allumé
pour toujours, **symptôme NEUF que le lot aurait introduit**. L'ordre du code
l'évite déjà — `untrack` vide le sac avant toute lecture — mais l'exclusion rend
la propriété STRUCTURELLE au lieu de la déduire d'un ordre qu'un lot voisin peut
changer. Un ENSEMBLE et non une socket, parce que le chemin du membre parti
rétracte plusieurs appareils en un geste.

#### 9. La sonde devient PLURIELLE et asynchrone

`isViewingAnyConversation(userId, conversationIds)`. Les deux formes sont des
conséquences du même fait. PLURIELLE parce que son unique consommateur réel —
`batteryContextReaderOf` — demande « ce lecteur regarde-t-il l'un des
tête-à-tête qu'il partage avec l'émetteur ? » : posée conversation par
conversation, elle coûterait une lecture de grappe par identifiant pour un
savoir que la MÊME lecture rend d'un coup. ASYNCHRONE parce qu'aucune lecture de
grappe ne l'est. Elle ne rejette pas, et sa lecture part AVEC les deux lectures
de base de `contextOf` au lieu d'après elles — la sonde est posée par LECTEUR
d'un éventail, donc sa latence se paie autant de fois qu'il y a de lecteurs.

#### 10. La course bornée a un cœur, `boundedRoomRead.ts`

Troisième module de la famille à en avoir besoin. Ce qui n'y déménage PAS est
délibéré : l'ÉCHÉANCE de chaque famille (leur égalité de 1 s est une
coïncidence de mesure, pas un invariant — un défaut partagé en ferait un
invariant par accident) et la COMPOSITION de son verdict, qui est ce qui diffère
d'une famille à l'autre et ce qu'un futur lot ira chercher chez elle.
`typingDeviceRegistry` (#23598) a été exempté le temps d'un cycle, pour une
raison de manœuvre et non un arbitrage — son fichier était écrit par une branche
VIVANTE, et le lot qui n'a rien écrit cède le fichier (#5243). Cette branche a
fusionné pendant ce cycle, donc la raison est tombée et il a rejoint le cœur
dans le même lot (#23693, fermée). **Il ne reste qu'UN site de la course dans la
passerelle.**

### Alternatives rejetées

- **Un jeu de clés Redis `viewing:<c>:<u>` à TTL.** Fuite sur un nœud qui tombe,
  TTL à aligner sur une péremption client qui n'existe pas (voir la décision 7),
  et un espace de noms de plus.
- **Une room dédiée `viewing:<c>`.** Elle rendrait la lecture de `viewersOf`
  beaucoup plus petite que la room de conversation. Rejetée : elle n'évite pas le
  sac (il faut toujours nommer le lecteur, et son identité vit dans les rooms),
  elle alloue un espace de noms, et le coût qu'elle économise est payé une fois
  par ouverture d'écran sur un chemin qui fait déjà quatre lectures de base.
  À reprendre si le relevé de #21082 se dégrade à deux nœuds.
- **Retirer les deux cartes d'instance au profit des seules lectures.** Voir la
  décision 6 : la forme la plus propre et la moins disponible.
- **`serverSideEmit` avec acquittement**, qui demanderait à chaque nœud son index
  de regards en un aller-retour et rendrait l'énumération de #23692 gratuite.
  Rejetée : elle introduirait une SECONDE mécanique de lecture de grappe dans une
  famille qui en a une, pour fermer une limite déclarée dont le coût est connu.
- **Faire de `emitRoomSnapshots` une lecture par conversation de la socket.** Son
  coût croît avec l'APPARTENANCE, l'inverse de l'arbitrage de
  `conversationRoomOccupants`. La limite est déclarée et suivie : **#23692**.

### Conséquences

- `viewing:start` paie une lecture de grappe ; sa fermeture une ; un départ une,
  quel que soit le nombre d'écrans. Zéro quand le savoir local suffit à répondre
  « oui ».
- La sonde paie une lecture par LECTEUR d'un éventail de batterie, concurremment
  avec les deux lectures de base de ce lecteur, et zéro quand le lecteur regarde
  déjà depuis ce nœud. À un nœud, l'adaptateur s'arrête à `numSub <= 1` : la
  lecture est locale (~65 µs d'aller-retour, relevé de #21082).
- Échéance de 1 s, redéclarée avec sa raison.
- La référence de socket vit dans l'entrée du registre, avec exactement sa durée
  de vie : `untrack` la retire au départ de la socket.
- **La famille n'est pas close** : #23600 (la carte des partages en direct) est
  de la même forme, et son `unproven` s'instruit à part — un partage de position
  non rejoué n'a pas de pouls qui le rattrape dans les deux secondes.

Journal : `tasks/realtime-sync-audit-2026-12-13-cycle283-23599.md`.
