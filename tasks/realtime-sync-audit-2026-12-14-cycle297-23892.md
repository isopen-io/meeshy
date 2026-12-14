# Cycle 297 — un pair CONNECTÉ mais hors du salon du fil était manqué par l'émission ET par la file (#23892)

## D'où vient ce lot

Du suivi NOMMÉ du cycle 295, écrit en toutes lettres : « La file reste désarmée
pour un pair connecté hors room, quelle que soit la famille. Ce lot ferme
l'ÉMISSION de ce site, pas la file. […] À instruire comme un lot à part. »

## Le défaut

`enqueueForOfflineParticipants` saute tout participant que `reachableHere` juge
joignable. Son arithmétique répond **« ce compte a-t-il une socket ? »** là où son
nom promet **« l'émission vivante de CET événement l'a-t-elle atteint ? »**. Les
deux ne coïncident que si l'émission adresse les rooms PERSONNELLES des
participants vivants.

Un pair sort du salon du fil par un **départ délibéré** : les deux clients
mobiles émettent `conversation:leave` à la fermeture du dernier écran de la
conversation (`ConversationSocketHandler.deactivate` → `leaveConversation` côté
iOS, `ConversationRoomRegistry` côté Android). Et **un départ délibéré
n'inscrivait rien** : les deux seuls écrivains d'`unreachableConversations` sont
des ÉCHECS de jonction (`AuthHandler`, `midSessionRoomAdmission`).

Le pair était donc hors de la room pour l'émission ET tenu pour joignable par la
file. **Les deux canaux le manquaient, et rien n'étant écrit, rien ne se
rejouait.**

### Ce que ça coûtait, MESURÉ

Le relevé des 14 sites d'enfilage de production et de l'adresse EFFECTIVE de leur
émission (lue sur l'expression `io.to(...)`, jamais sur son commentaire) rend
deux familles room-only, et ce sont **les deux qui portent le texte d'un message
neuf ou sa traduction** :

| famille | adresse | conséquence |
|---|---|---|
| `message:new`, ses DEUX producteurs (`MessageHandler.broadcastNewMessage`, `postMessageSyncFanOut`) | `io.to(room).except(...)` en régime nominal — la room personnelle n'est servie qu'à l'EXPÉDITEUR, aux lecteurs MASQUÉS, et à tous en régime par lecteur | un pair qui a fermé le fil ne reçoit **pas le message**, et rien ne le rejoue |
| `message:translation` d'un message PROTÉGÉ (vue unique / flouté / éphémère) | `roomBranchServes: false` rend l'adresse INERTE (`readershipAudienceRooms`) — restriction DÉLIBÉRÉE (#20892) | la traduction n'atteint pas ce pair |

Les douze autres adressent les rooms personnelles. **Cinq familles avaient fermé
le trou chacune de son côté**, en élargissant leur adresse ; aucune n'avait
corrigé la file — et `messageNewEmission.emitPerReader` l'écrivait déjà :
« la file hors ligne ne les compense pas, puisqu'elle saute les comptes
CONNECTÉS ».

## Ce que ce lot a appris

### 1. Une loi d'audience peut être juste et n'avoir que la moitié de ses écrivains

`socketReachability.ts` énonce la bonne loi — « un compte est joignable pour une
conversation dès qu'UNE de ses sockets est dans la room » — avec la bonne
structure (fait par SOCKET, entrée du COMPTE dérivée par INTERSECTION). Elle est
documentée sur trente lignes, elle a sa jumelle de mi-session, elle a ses
témoins. **Et elle n'avait d'écrivains que pour UNE des deux façons de ne pas
être dans une room.**

> **Une loi se vérifie par ses ÉCRIVAINS autant que par son énoncé.** La question
> à poser à un fait dérivé n'est pas « la dérivation est-elle juste ? » mais
> **« qui ÉCRIT le fait dont elle dérive, et ce "qui" couvre-t-il tous les
> chemins par lesquels le fait devient vrai ? »**. Ici le chemin manquant est le
> plus banal de tous : fermer un écran.

C'est le symétrique de la leçon 261 (« une énumération porte la seconde
affirmation que personne ne vérifie ») appliquée non à une liste de sites mais à
un ensemble de PRODUCTEURS.

### 2. Le verdict d'une file se lit contre l'ADRESSE d'une émission, pas contre un état du compte

Cinq familles ont élargi leur adresse, une par cycle, sans que la file bouge.
Chacune avait raison et aucune ne pouvait fermer la classe, parce que le verdict
vit dans une unité PARTAGÉE dont la question était mal posée : la joignabilité
n'est pas une propriété du compte, c'est une relation entre un compte et
**l'adresse qu'on vient d'employer**.

> Devant un prédicat partagé qui porte un nom relationnel (`reachableHere`,
> `visibleTo`, `servedBy`), demander : **quelle est l'autre moitié de la
> relation, et le prédicat la reçoit-il ?** Quand elle manque, le prédicat se
> contente de ce qu'il a — et il répond à une question voisine, plausible, et
> fausse pour une partie des appelants.

### 3. Le DÉFAUT d'une déclaration décide de ce que son vieillissement coûte

L'énumération des douze sites qui déclarent `participant-rooms` est une
énumération, donc elle vieillira. Ce qui la rend INOFFENSIVE est le sens du
défaut : une famille neuve qui oublie de déclarer retombe sur
`conversation-room`, donc **sur-enfile** — un doublon que les trois clients
absorbent (le dépôt l'a mesuré en #16687 : le web fusionne par id, iOS garde un
jeu de vus calé sur le TTL de la file, Android fait un upsert par clé primaire).
L'oubli inverse perdrait le message.

> **Un défaut de paramètre est un arbitrage de sécurité, pas une commodité
> d'appel.** La question n'est pas « quelle valeur est la plus fréquente ? » mais
> **« que coûte l'omission dans chaque sens ? »**.

### 4. Une déclaration se pose là où la BRANCHE se choisit

`messageNewLiveAudience` vit dans `messageNewEmission.ts`, à côté du `if` qui
choisit entre le régime nominal et le régime par lecteur ; `deliverTextTranslation`
dérive la sienne du booléen MÊME qu'il passe à `readershipAudienceRooms` ;
`broadcastLinkMessage` de la présence de `prisma`, la condition exacte de son
repli. Aucune n'est recopiée.

> Une déclaration posée au site d'ENFILAGE serait vraie le jour du lot et fausse
> au premier changement d'adresse — et sa fausseté n'aurait aucun site où
> rougir. Posée à côté de la branche, elle part dans le même diff.

## L'implémentation

- **`socketReachability.ts`** gagne `leftConversations`, un fait de socket
  DISTINCT de l'échec de jonction, combiné par la même intersection et dans une
  fonction séparée : les fondre en une seule rendrait l'ensemble vide pour un
  compte dont une socket a échoué et une autre est sortie, donc le déclarerait
  joignable.
- **`ConversationHandler`** l'écrit : `_noteRoomMembershipChange` au `leave` et
  au `join`, APRÈS l'appel qui en produit l'effet, puis DÉRIVE l'entrée du compte
  (`liveSocketsOf` + `withCombinedReachability`). `userSockets` devient une
  dépendance REQUISE — sans elle, un départ écrit sur une socket déclarerait le
  compte entier hors du salon.
- **`offlineParticipantQueue`** gagne `liveAudience`, le second terme de la
  relation. `'participant-rooms'` garde l'arithmétique d'avant le lot ;
  `'conversation-room'`, le défaut, interroge le départ.

**Les marqueurs d'ÉCHEC de jonction ne changent pas de régime**, et c'est
délibéré : leur valeur peut signer une socket qui n'a rejoint AUCUNE room, donc
« injoignable quelle que soit l'adresse » reste le repli juste pour eux. Un
témoin le gèle.

## Gates

| gate | résultat |
|---|---|
| `npx tsc --noEmit` (passerelle), sur l'arbre FUSIONNÉ avec `dev` | **0** |
| témoins neufs | **11** (6 sur la file, 4 sur le départ, 1 sur la déclaration du lien) |
| `src/socketio/` + `unit/socketio` + les handlers touchés, arbre fusionné | **409 suites / 5 324 témoins verts** |
| `node scripts/ci/gates-transverses.mjs gateway` | 3 rouges, tous dans la famille des binaires absents (`ExifStrip` ×2, `avif-variants`) — verdict PARTIEL annoncé par l'outil |
| `gateway-file-size-budget` (#4426) | vert APRÈS extraction — voir ci-dessous |
| `tsc-never-loaded-tests-ratchet` (#6160) | vert en RELANCE ISOLÉE (sixième espèce : la passe entière sature la mémoire du conteneur) |

### Le cliquet transverse a mordu, et c'est la leçon de #23775 qui l'a attrapé

Deux des fichiers que ce lot touche sont DÉJÀ hors budget (`MeeshySocketIOManager.ts`,
`MessageHandler.ts`), et la règle du dépôt est sans appel : *ajouter à un fichier
hors budget est interdit, on extrait d'abord*. Aucun gate « par domaine » ne
l'aurait dit — c'est `gates-transverses.mjs gateway` qui l'a rendu, exactement
l'usage pour lequel il a été écrit trois jours plus tôt.

L'extraction retenue n'est pas une compression : le littéral de paramètres de
`enqueueOfflineLinkMessage` était RECOPIÉ dans `broadcastLinkMessage.ts`, et
#23892 — en ajoutant `liveAudience` — lui faisait payer la recopie une troisième
fois. Il devient `LinkMessageQueueParams`, un type NOMMÉ, la même réparation que
`MessageMutationQueueParams` (#16964) pour la même raison (leçon 279 : un relais
qui recopie champ par champ retient en silence chaque champ ajouté en amont).
Le reste des lignes vient de commentaires descendus à UNE ligne par site : le
raisonnement vit à son site unique (`LiveAudienceAddress`,
`messageNewLiveAudience`), et un renvoi vaut mieux qu'une paraphrase à quatre
exemplaires.

### ROUGE prouvé cinq fois

| mutation | ce qui tombe |
|---|---|
| la file ignore le départ (le défaut d'origine) | **2** — le témoin explicite et celui du DÉFAUT |
| la file ignore l'adresse déclarée (arme toujours) | **1** — « n'enfile PAS quand l'émission adresse les rooms personnelles », et elle seule |
| le départ ne s'inscrit plus | **2** — le fait de socket et l'entrée du compte |
| le retour n'EFFACE plus | **1** — et c'est le témoin qui compte le plus : un marqueur sans retrait enfilerait à vie |
| la combinaison par UNION au lieu de l'INTERSECTION | **1** — « un SECOND appareil resté dans le salon garde le compte joignable » |

Aucune mutation ne fait tomber tous les témoins, et c'est une propriété : chaque
moitié du lot a ses propres gardes, donc un rouge NOMME la moitié qui a cédé.

## Ce qui reste, nommé

- **Un cliquet qui exige la déclaration à chaque site d'enfilage** n'existe pas.
  Il serait une OPTIMISATION, pas une garde de correction (l'omission coûte un
  doublon, voir la leçon 3 ci-dessus) — et il ne doit pas se greffer sur
  `live-emission-before-enqueue-sweep.ts`, qui garde une autre question (l'ORDRE
  de l'émission et de l'enfilage). Lot à part.
- **`message:translation` d'un message protégé reste room-only par décision**
  (#20892) : ce lot lui donne la file, il ne lève pas la restriction.
- **La portée reste celle du NŒUD.** `connectedUsers` est une carte de processus
  et `liveSocketsOf` ne lit que le namespace local : un compte dont la socket
  vit sur un autre nœud n'a pas d'entrée, donc la file l'enfile comme hors ligne
  — le repli juste, et le même qu'avant ce lot.
- **#23768** reste le plafond de cette routine pour les lots Android et iOS.
