# Architecture Socket.IO - Meeshy Gateway

## Vue d'ensemble

Architecture modulaire pour la gestion des connexions WebSocket temps réel. Organisée en handlers spécialisés pour une maintenance et une scalabilité optimales.

## Structure

```
src/socketio/
├── MeeshySocketIOManager.ts      # Gestionnaire principal
├── CallEventsHandler.ts          # Gestion des appels video/audio
├── handlers/
│   ├── index.ts                  # Exports centralises
│   ├── AuthHandler.ts            # Authentification (JWT, sessions)
│   ├── MessageHandler.ts         # Envoi/broadcast messages
│   ├── ReactionHandler.ts        # Reactions aux messages
│   ├── StatusHandler.ts          # Typing indicators
│   ├── ConversationHandler.ts    # Join/leave conversations
│   └── SocialEventsHandler.ts    # Posts, stories, statuts, commentaires
└── utils/
    ├── index.ts                  # Exports centralises
    └── socket-helpers.ts         # Helpers Socket.IO
```

## Handlers

### AuthHandler
**Responsabilité:** Authentification des connexions Socket.IO

**Événements gérés:**
- `authenticate` - Authentification manuelle
- `disconnect` - Déconnexion et nettoyage
- Auto-authentification via JWT/sessionToken

**Méthodes principales:**
```typescript
handleTokenAuthentication(socket: Socket): Promise<void>
handleManualAuthentication(socket: Socket, data: AuthData): Promise<void>
handleDisconnection(socket: Socket): void
```

**Dépendances:**
- PrismaClient (DB)
- StatusService (mise à jour activité)
- Maps de connexion (connectedUsers, socketToUser, userSockets)

---

### MessageHandler
**Responsabilité:** Gestion des messages et broadcast temps réel

**Événements gérés:**
- `message:send` - Envoi message texte
- `message:send-with-attachments` - Envoi message avec fichiers

**Méthodes principales:**
```typescript
handleMessageSend(socket, data, callback): Promise<void>
handleMessageSendWithAttachments(socket, data, callback): Promise<void>
broadcastNewMessage(message, conversationId, socket): Promise<void>
```

**Fonctionnalités:**
- Validation longueur messages (config/message-limits)
- Support utilisateurs anonymes
- Broadcast avec traductions et stats
- Mise à jour unread counts
- Gestion des attachments (images, audio, vidéo)

**Dépendances:**
- MessagingService (logique métier)
- StatusService (activité)
- NotificationService (notifications push)
- ConversationStatsService (statistiques)

---

### ReactionHandler
**Responsabilité:** Réactions aux messages (emoji)

**Événements gérés:**
- `reaction:add` - Ajouter réaction
- `reaction:remove` - Retirer réaction
- `reaction:request-sync` - Synchroniser réactions

**Méthodes principales:**
```typescript
handleReactionAdd(socket, data, callback): Promise<void>
handleReactionRemove(socket, data, callback): Promise<void>
handleReactionSync(socket, messageId, callback): Promise<void>
```

**Fonctionnalités:**
- Support utilisateurs authentifiés et anonymes
- Broadcast temps réel (reaction:added / reaction:removed)
- Création de notifications pour auteurs
- Agrégation des réactions par emoji

**Dépendances:**
- ReactionService (logique métier)
- NotificationService (notifications)

---

### StatusHandler
**Responsabilité:** Indicateurs de statut utilisateur

**Événements gérés:**
- `typing:start` - Début de frappe
- `typing:stop` - Fin de frappe

**Méthodes principales:**
```typescript
handleTypingStart(socket, data): Promise<void>
handleTypingStop(socket, data): Promise<void>
```

**Fonctionnalités:**
- Vérification préférences confidentialité (showTypingIndicator)
- Broadcast sélectif (sauf émetteur)
- Mise à jour lastActiveAt (throttled à 5s)
- Support utilisateurs anonymes

**Dépendances:**
- StatusService (activité)
- PrivacyPreferencesService (confidentialité)

---

### ConversationHandler
**Responsabilité:** Gestion des conversations (rooms Socket.IO)

**Événements gérés:**
- `conversation:join` - Rejoindre conversation
- `conversation:leave` - Quitter conversation

**Méthodes principales:**
```typescript
handleConversationJoin(socket, data): Promise<void>
handleConversationLeave(socket, data): Promise<void>
sendConversationStatsToSocket(socket, conversationId): Promise<void>
```

**Fonctionnalités:**
- Gestion des rooms Socket.IO (`conversation:${id}`) via `ROOMS.conversation(id)`
- Normalisation des IDs (ObjectId vs identifier)
- Envoi des statistiques de conversation
- Émission événements joined/left

**Dépendances:**
- ConversationStatsService

---

### SocialEventsHandler
**Responsabilite:** Broadcasting temps reel pour les features sociales (posts, stories, statuts, commentaires)

**Events emis (serveur → clients):**
- `post:created` / `post:updated` / `post:deleted` - CRUD posts
- `post:liked` / `post:unliked` / `post:reposted` / `post:bookmarked` - Interactions posts
- `story:created` / `story:viewed` / `story:reacted` - Stories
- `status:created` / `status:updated` / `status:deleted` / `status:reacted` - Moods/Statuts
- `comment:added` / `comment:deleted` / `comment:liked` - Commentaires

**Events ecoutes (client → serveur):**
- `feed:subscribe` - S'abonner aux updates feed
- `feed:unsubscribe` - Se desabonner

**Rooms utilisees:**
- `feed:${userId}` via `ROOMS.feed(userId)` - Room personnelle pour updates des amis
- `user:${userId}` via `ROOMS.user(userId)` - Notifications personnelles

---

## Utilitaires (socket-helpers.ts)

### Fonctions d'extraction
```typescript
extractJWTToken(socket: Socket): string | undefined
extractSessionToken(socket: Socket): string | undefined
```

### Gestion utilisateurs
```typescript
getConnectedUser(userIdOrToken, connectedUsers): ConnectedUserResult | null
buildAnonymousDisplayName(anonymousUser): string
```

### Normalisation
```typescript
normalizeConversationId(conversationId, prismaFindUnique): Promise<string>
```

### Gestion des rooms
```typescript
getConversationRoomId(conversationId): string
extractConversationIdFromRoom(roomId): string | null
```

### Type guards
```typescript
isValidConversationId(conversationId): conversationId is string
isValidMessageContent(content): content is string
```

---

## Flux d'Événements

### 1. Connexion Utilisateur
```
Client se connecte
  ↓
Socket.IO: connection event
  ↓
AuthHandler: handleTokenAuthentication()
  ↓
Validation JWT/sessionToken
  ↓
Mise à jour maps de connexion
  ↓
Émission: authenticated
  ↓
StatusService: updateLastSeen()
```

### 2. Envoi de Message
```
Client: message:send
  ↓
MessageHandler: handleMessageSend()
  ↓
Validation longueur message
  ↓
MessagingService: handleMessage()
  ↓
Création message en DB
  ↓
newMessage/broadcastNewMessage.ts — LE diffuseur, commun au WebSocket et a REST
  ↓
1. message:new en direct (participants lus AVANT pour une reponse ou un transfert seulement)
  ↓
2. File hors ligne : la seule sortie DURABLE, rien de ce qui suit ne la retarde
  ↓
3. mention:created, puis conversation:updated et conversation:unread-updated
  ↓
4. Accuse de remise (✓ → ✓✓), detache
  ↓
NotificationService: créer notifications
```

### 3. Ajout de Réaction
```
Client: reaction:add
  ↓
ReactionHandler: handleReactionAdd()
  ↓
ReactionService: addReaction()
  ↓
Création réaction en DB
  ↓
Broadcast: reaction:added
  ↓
NotificationService: notifier auteur message
```

### 4. Typing Indicator
```
Client: typing:start                      Client: typing:stop
  ↓                                         ↓
StatusHandler: handleTypingStart()        StatusHandler: handleTypingStop()
  ↓                                         ↓
Limite de débit (TYPING_INDICATOR)        activeTypers[socket.id] ?
  ↓                                         ↓        ↓
Vérification participation                 non      oui
  ↓                                          ↓        ↓
Vérification préférences confidentialité   RETOUR   Retrait du suivi + de la fenêtre de throttle
  ↓                                        (0 I/O,   ↓
Récupération nom d'affichage                0 emit)  Broadcast: typing:stop (identité du start)
  ↓
Suivi dans activeTypers (AVANT le throttle d'émission)
  ↓
Broadcast: typing:start (vers conversation room, sauf émetteur)
```

**`activeTypers` est la seule autorité du chemin `typing:stop`.** Un stop retracte un start que CE
socket a diffusé ; `_trackTyping` n'inscrit que les starts ayant franchi les portes participation et
confidentialité, donc l'entrée de suivi vaut à la fois autorisation, audience et charge utile.

- **Pas d'entrée ⇒ rien n'a jamais été montré, donc rien à reprendre.** Le retour est immédiat,
  AVANT toute I/O : `typing:start` est limité en débit, `typing:stop` ne l'est pas, et re-vérifier
  participation + préférence + viewers bloqués faisait payer 3 requêtes base et un fan-out N-way à
  chaque paquet non apparié.
- **Une entrée ⇒ ne jamais re-vérifier ces portes.** Le start est déjà parti ; les re-vérifier ne
  peut que refuser de le reprendre — c'est ainsi qu'un participant retiré en cours de frappe laissait
  un « X écrit… » fantôme jusqu'à sa déconnexion.
- **L'identité diffusée est celle capturée au start** (`username`/`displayName` portés par l'entrée),
  pour que la retraction désigne exactement qui les pairs ont vu, même après un renommage.

---

## Constantes et Conventions

### Source de verite
Tous les noms d'evenements et rooms sont definis dans `packages/shared/types/socketio-events.ts`:
- `SERVER_EVENTS` — 52 evenements serveur → client
- `CLIENT_EVENTS` — 23 evenements client → serveur
- `ROOMS` — helpers pour construire les noms de rooms

### Convention de nommage
- **Events:** `entity:action-word` (colons + hyphens, jamais underscores)
  - Exemples: `message:new`, `reaction:request-sync`, `call:participant-left`
- **Rooms:** `entity:${id}` (colons, jamais underscores)
  - Exemples: `conversation:abc123`, `user:xyz789`, `feed:user123`

### Usage dans le code
```typescript
import { SERVER_EVENTS, CLIENT_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';

// Events
socket.on(CLIENT_EVENTS.MESSAGE_SEND, handler);
io.to(room).emit(SERVER_EVENTS.MESSAGE_NEW, payload);

// Rooms
socket.join(ROOMS.conversation(conversationId));
io.to(ROOMS.user(userId)).emit(SERVER_EVENTS.NOTIFICATION_NEW, data);
```

### Regles strictes
- **JAMAIS** de string hardcodee pour un event ou un room
- **TOUJOURS** utiliser les constantes `SERVER_EVENTS`, `CLIENT_EVENTS`, `ROOMS`
- Les tests doivent aussi importer les constantes (pas de mock avec valeurs hardcodees)

---

## Patterns de Conception

### 1. Dependency Injection
Chaque handler reçoit ses dépendances via le constructeur:
```typescript
constructor(deps: HandlerDependencies) {
  this.prisma = deps.prisma;
  this.service = deps.service;
  // ...
}
```

### 2. Separation of Concerns
- **Handlers:** Gestion des événements Socket.IO
- **Services:** Logique métier
- **Utils:** Fonctions réutilisables

### 3. Error Handling
```typescript
try {
  // Logic
} catch (error) {
  console.error('[HANDLER] Erreur:', error);
  if (callback) callback({ success: false, error: 'Message' });
}
```

### 4. Type Safety
```typescript
// Typage strict des événements
socket.on(CLIENT_EVENTS.MESSAGE_SEND, async (
  data: { conversationId: string; content: string },
  callback?: (response: SocketIOResponse<{ messageId: string }>) => void
) => {
  // Implementation
});
```

---

## Configuration Socket.IO

### Initialisation
```typescript
new SocketIOServer(httpServer, {
  path: '/socket.io/',
  transports: ['websocket', 'polling'],
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
    credentials: true
  },
  pingTimeout: 10000,      // 10s avant disconnect
  pingInterval: 25000,     // 25s entre pings
  connectTimeout: 45000    // 45s timeout connexion
});
```

### Rooms
- **Conversation:** `ROOMS.conversation(id)` → `conversation:${id}` - Messages et evenements
- **User:** `ROOMS.user(id)` → `user:${id}` - Notifications personnelles
- **Feed:** `ROOMS.feed(id)` → `feed:${id}` - Updates du feed social
- **Call:** `ROOMS.call(id)` → `call:${id}` - Appels video/audio

> **Convention:** Toujours utiliser les helpers `ROOMS.*()` de `@meeshy/shared/types/socketio-events` — jamais de string hardcodee.

#### Quel `id` passer a `ROOMS.user()` ?

**`participant.userId ?? participant.id`, jamais `participant.userId` seul.** Un
participant sans ligne `User` (invite de lien partage) a bien une room
personnelle : `AuthHandler` la lui fait rejoindre sous son **`Participant.id`**.
L'adresser par `userId` seul ne saute donc pas une room absente, il en saute une
qui existe — et c'est la seule par laquelle ce participant recoit quoi que ce
soit une fois sorti de `conversation:<id>`.

Ne pas ecrire la regle a la main : `participantUserRooms(participants, seed?)`
(`socketio/emitToConversationParticipants.ts`) rend la liste de rooms dedupee,
et `emitToConversationParticipants(...)` fait en plus le chainage
`conversation` + rooms personnelles pour les evenements qui concernent toute la
conversation. Ces deux unites existent parce que la regle a ete re-ecrite a la
main **neuf fois**, et ratee **huit** : trois copies de l'eventail d'accuses
(cycle 43), puis les trois emetteurs de `conversation:updated`, la quatrieme
copie des accuses et le rejeu de remise a la reconnexion (cycle 44).

Deux pieges qui ne se voient pas a la relecture :

1. **Le `select` Prisma doit charger `id` ET `userId`.** Quatre des huit sites
   selectionnaient `{ userId: true }` : l'identite de repli n'y etait pas
   ignoree, elle n'etait jamais lue.
2. **Le filtre peut etre en amont de l'emission.** Un `if (row.userId)` a la
   construction d'une `Map`, ou un `where: { userId: { not: null } }`, produit
   exactement le meme trou sans qu'aucun `ROOMS.user(` ne paraisse fautif.

Exception unique et deliberee : `utils/callEndedFanout.ts` filtre bien les
anonymes, parce que l'audience de terminaison d'un appel doit refleter son
audience d'invitation et que `call:initiated` porte le meme filtre — un
participant sans compte n'est jamais sonne. La raison est ecrite dans le fichier.

#### La regle a une SECONDE moitie : ce qui peut etre DIVULGUE

`userId ?? participantId` repond a « quelle room ». Elle ne repond PAS a « que
mettre dans un champ de payload nomme `userId` », et les deux reponses divergent
exactement sur la population sans compte :

| Usage | Valeur attendue | Pour un invite de lien |
|---|---|---|
| Cle de `ROOMS.user()` | `userId ?? participantId` | son `Participant.id` — **la room existe** |
| Champ de payload `userId` | `User.id` ou `null` | **`null`** |

`UnifiedAuthContext.userId` n'est pas UNE identite mais DEUX repliees dans une
seule variable : `User.id` pour un inscrit, `Participant.id` pour un invite
(`middleware/auth.ts`). Les deux roles ont longtemps partage cette variable, et
c'est la forme ROOM qui gagnait — le champ du contrat partait donc en portant un
`Participant.id`. **Aucun type ne rattrapait le mensonge** : les deux espaces
d'id sont des ObjectId de 24 caracteres, indiscernables par la forme ; seule
l'ORIGINE de la valeur les distingue, et elle se perd a la copie. Corrige sur les
cinq routes REST par la PR #3052 ; les emetteurs SOCKET, qui derivaient
l'identite d'une COLONNE Prisma (`participant.userId`, nulle par construction
pour une ligne sans compte), avaient la separation gratuitement.

Piege symetrique, et c'est celui qui coute le plus cher : **nuller le champ du
contrat sans deriver la cle de room a part eteint le badge de toute la
population anonyme.** `ROOMS.user(null)` collerait leur compteur definitivement.
Les deux moities se corrigent ensemble ou pas du tout.

**Corollaire sur les champs par-acteur.** `lastReadAt` et `unreadCount`
(`ReadStatusUpdatedEventData`) sont scopes sur l'ACTEUR, et l'acteur se reconnait
par `userId ?? participantId` — la MEME regle, pour la meme raison. Un client
sans compte qui ne comparerait que `userId` ne pourrait jamais reconnaitre ses
propres autres appareils, maintenant que ce champ vaut legitimement `null` pour
lui. Une seule regle d'identite d'acteur dans tout le systeme, pas deux.

#### Un champ scope sur l'acteur ne s'adresse pas a l'eventail

Reconnaitre l'acteur est une chose ; **lui adresser ce qui ne regarde que lui en
est une autre**, et c'est la moitie qui manquait. `lastReadAt` et `unreadCount`
ne decrivent pas la conversation mais UNE personne : de combien elle est en
retard sur ce fil, et quand elle l'a rattrape. Ils partaient pourtant dans
l'eventail, donc chaque pair recevait l'arriere de celui qui venait de lire.

Le raisonnement qui l'interdit etait deja ecrit dans le code — mais applique a
une seule des deux branches. Le commentaire du `type: 'received'` justifie
l'ABSENCE de ces champs en partie parce qu'ils « divulgueraient inutilement
l'arriere de l'acteur a tous les pairs de la room ». La phrase vaut mot pour mot
pour le `type: 'read'`, ou ils SONT diffuses a toute la conversation.

La forme retenue, sur les deux routes qui emettent l'evenement :

```ts
emitToConversationParticipants({
  io, conversationId, participants, events,
  payload: peerPayload,                                   // sans les deux champs
  exceptRoom: actorReadSync ? ROOMS.user(personalRoomKey) : null,
});
if (actorReadSync) {
  const actorPayload = { ...peerPayload, ...actorReadSync };
  io.to(ROOMS.user(personalRoomKey)).emit(...)            // la version complete
}
```

Trois points qui ne se devinent pas :

1. **`exceptRoom` n'est pas decoratif.** Retirer la room personnelle de l'acteur
   de la chaine ne suffit pas : la room de conversation est chainee aussi, et
   elle tient ses sockets des qu'il a le fil ouvert. Sans `.except()`, il
   recevrait la copie des pairs EN PLUS de la sienne — la garantie « une seule
   copie par socket » tombe, sur l'evenement precisement ou les deux copies
   different.
2. **L'exclusion est conditionnee a `actorReadSync`.** Sur un `received` les deux
   payloads seraient identiques : exclure l'acteur lui couterait l'evenement
   sans rien proteger.
3. **Aucun client ne perd rien.** Les appareils de l'acteur recoivent toujours
   les deux champs, par la room que toute session rejoint a l'authentification.
   Le seul consommateur qui les lit (`ConversationStoreSocketBridge`, iOS)
   conditionne deja leur usage a « l'acteur, c'est moi » ; web et Android ne les
   declarent meme pas. **Un pair ne les recevait que pour les jeter.**

La lecon generale : la preference d'accuses de lecture qui autorise cette
diffusion consent a « j'ai lu ton message », pas a la publication d'un arriere.
Un champ scope sur une personne se verifie a l'ADRESSAGE, pas seulement a la
lecture — « le client saura l'ignorer » n'est pas une reponse a « pourquoi le
recoit-il ».

---

## L'apercu de la ligne de liste — qui l'emet, et A QUEL INSTANT

`conversation:updated` est le SEUL evenement qui rafraichit la ligne de la liste
de conversations. Il porte un groupe indissociable — `lastMessagePreview`,
`lastMessageTranslations`, `lastMessageOriginalLanguage` — resolu **par
destinataire**, parce que la carte de traductions est filtree au prisme du
lecteur (`resolveLastMessagePreviewPrism`).

Trois FAMILLES d'emetteurs, et leur difference n'est pas le transport mais
l'INSTANT :

| Famille | Declencheur | Portee |
|---|---|---|
| `syncConversationListOnNewMessage` (WebSocket et REST) | envoi | tous les participants |
| `emitConversationPreviewUpdate` — edition, suppression, epinglage, resume d'appel | mutation | tous les participants |
| `MeeshySocketIOManager._handleTextTranslationReady` | **traduction NLLB qui atterrit** | `PreviewUpdateScope` |

Le troisieme existe parce que les deux premiers ne suffisent pas : l'apercu est
servi **a l'envoi**, a un instant ou `Message.translations` vaut encore `null` —
la traduction arrive une a deux secondes plus tard par ZMQ. Sans lui, la carte
n'est jamais reservie et la ligne reste dans la langue de l'expediteur pour
toujours. `message:translation`, lui, ne rafraichit rien : les clients le rangent
dans leur cache MESSAGE, jamais dans la ligne de liste.

Il est le seul a passer un `scope`, et les deux bornes sont obligatoires :

- **`onlyIfLatestIs`** — un message plus recent est arrive pendant que la
  traduction volait ? Reservir l'ancien ferait RECULER la ligne de liste.
- **`onlyIfPreviewCarriesLanguage`** — un lecteur hors de cette langue recevrait
  un payload identique a l'octet pres. Sans ce filtre, une conversation a N
  langues paie N fan-outs complets par message.

**Regle** : tout nouvel ecrivain de `Message.translations` ou de `Message.content`
doit se demander si le message touche est le DERNIER de sa conversation — et si
oui, appeler `emitConversationPreviewUpdate`. Un champ d'apercu qui n'est jamais
reservi n'est pas « en retard », il est faux definitivement.

### `previewRecalculated` — pourquoi la troisieme famille se declare

Les clients tiennent le groupe d'apercu pour **monotone** : un `lastMessageAt`
plus ancien que celui de la ligne y designe un message perime, et tout le groupe
est ecarte (`ConversationStore.merging` cote SDK). La garde protege des deux
premieres familles, ou une diffusion arrivee dans le desordre porterait le texte
d'un message plus vieux sous l'horodatage du plus neuf.

`emitConversationPreviewUpdate` ne pousse PAS un message : il **recalcule**
l'apercu depuis l'etat courant de la base. Un tel apercu recule legitimement —
supprimer le dernier message pour tous fait redescendre la ligne sur le
PRECEDENT, et un lecteur qui masque son propre dernier message visible se voit
servir un remplacant plus ancien par construction. Du seul CONTENU, ce recul-la
est indiscernable d'une diffusion perimee : les deux reculent, les deux nomment
un autre `lastMessageId`. Seul l'emetteur sait lequel des deux il envoie.

Il pose donc `previewRecalculated: true`, et les deux familles message-driven
l'omettent — ce sont exactement celles que la garde protege. Cote client, la
monotonie ne cede que devant ce drapeau. Le champ est optionnel : un client qui
ne le lit pas garde l'ancienne regle a l'identique.

**Ce qu'il ne faut PAS faire** : omettre `lastMessageAt` du payload pour passer
sous la garde. Le champ deviendrait faux et le TRI de la liste avec lui — on
remplacerait un apercu perime par un tri perime.

---

## `message:translation` — la traduction doit aussi les lecteurs HORS LIGNE

Meme forme que `message:attachment-updated` ci-dessous, sur le texte. La
traduction NLLB atterrit une a deux secondes APRES l'envoi, par ZMQ, et
`_handleTextTranslationReady` la diffusait a la seule room `conversation:<id>`.

| Audience | Canal | Ce qu'elle perdait |
|---|---|---|
| lecteurs DANS le fil | room `conversation:<id>` | rien — la seule servie |
| lecteurs sur la LISTE | `emitConversationPreviewUpdate` sous `PreviewUpdateScope` | borne au DERNIER message et a la ligne de liste (cf. section precedente) |
| lecteurs HORS LIGNE | file de remise, `eventType: 'translation'` | le `message:new` mis en file a l'ENVOI porte `translations: []` — sans rejeu, la copie rejouee au reconnect reste dans la langue de l'expediteur **pour toujours** : aucun client ne refetch spontanement |

Le defaut etait exactement celui de la piece jointe non enrichie : le Prisme
devenait fonction de la CONNECTIVITE du lecteur — etre en ligne a l'instant ou
NLLB a repondu — et non de ses preferences de langue.

Deux points qui ne se devinent pas :

1. **`dedupKey` = `messageId:targetLanguage`**, pas `messageId`. Un message se
   traduit vers autant de langues que la conversation compte de langues de
   lecture ; l'identite par defaut `(messageId, eventType)` les ferait
   superseder l'une apres l'autre et le lecteur hors ligne ne convergerait que
   sur la derniere arrivee. Par langue, « le dernier payload gagne » est la
   bonne regle : une retraduction du meme couple (message, langue) remplace le
   texte precedent.
2. **Aucun acteur exclu.** NLLB n'est pas une personne, et l'auteur du message
   est precisement un participant dont la copie ne porte aucune traduction a
   l'envoi. Le rejeu ne porte jamais d'accuse de reception :
   `_emitDeliveryForDrainedMessages` filtre deja sur `eventType === 'new'` —
   une traduction n'est pas un message qui arrive.

---

## La pastille de non-lus — l'envoi n'est pas le seul instant qui la bouge

`conversation:unread-updated` est le SEUL signal qui deplace une pastille en vif.
Le compte lui-meme est derive des curseurs de lecture, donc toujours juste au
prochain refetch complet — mais la liste de conversations du web tourne en
`staleTime: Infinity` : sans poussee, la pastille garde sa valeur precedente
INDEFINIMENT. Elle ne vieillit pas, elle ment.

Un seul emetteur POUR L'ENVOI, `emitUnreadCountsToRecipients`
(`emitUnreadCountsToRecipients.ts`), partage par tous les appelants d'envoi.
L'exclusion porte sur l'AUTEUR du message, jamais sur l'acteur : c'est la seule
identite dont le compteur ne peut pas bouger (ses propres messages ne comptent
jamais dans ses non-lus).

**Mais l'evenement lui-meme a QUATRE emetteurs**, et cette ligne a longtemps dit
le contraire — c'est ce qui a permis a trois d'entre eux de diverger en silence
(cycles 62 et 63). Les trois autres ne poussent pas un compteur qui BOUGE, ils
le RESYNCHRONISENT :

| Emetteur | Quand | Calcule-t-il le pont ✦ ? |
|---|---|---|
| `emitUnreadCountsToRecipients` | envoi / suppression (table ci-dessus) | oui, en UN appel pour tous les destinataires |
| `MeeshySocketIOManager._emitUnreadCountsSnapshot` | reconnexion, toutes conversations du lecteur | oui, borne aux 30 lignes les plus recentes |
| `broadcastReadStatus` | accuse de lecture, vers les autres appareils de l'acteur | oui, seulement si la lecture est PARTIELLE |
| `ConversationHandler` | `conversation:join` | non |

### Le champ `bridge` porte TROIS etats, pas deux

Les deux clients recopient `bridge` INCONDITIONNELLEMENT dans leur cache de
liste. Ce qui arrive ECRIT, y compris quand rien n'arrive — un emetteur qui omet
le champ n'est donc pas muet, il ordonne un effacement. Le contrat porte les
trois phrases qu'un emetteur peut avoir a tenir :

| forme sur le fil | ce que ca veut dire | ce que le client fait |
|---|---|---|
| `bridge: {…}` | voici le pont de CE lecteur | il l'ecrit |
| `bridge: null` | j'ai calcule, il n'y en a pas | il EFFACE |
| cle ABSENTE | je n'ai pas calcule | il GARDE le sien |

`bridgeComputed()` / `bridgeNotComputed()` (`unreadBridgeField.ts`) sont les deux
seules facons d'ecrire ce champ — aucun emetteur ne construit l'objet a la main.
`unreadCount === 0` releve du PREMIER : le contrat gele §3.2 prouve l'absence de
pont sans ouvrir de requete. Une passe qui TOMBE, ou une conversation au-dela de
la borne de l'instantane de reconnexion, relevent du second — se taire ne coute
rien, et `null` y ordonnerait un effacement qu'aucun calcul ne justifie.

| Instant | Appelant | Ce qui bouge |
|---|---|---|
| envoi WS | `MessageHandler._updateUnreadCounts` | +1 chez les destinataires |
| envoi REST/ZMQ | `MeeshySocketIOManager` | idem |
| envoi par lien de partage | `broadcastLinkMessage` | idem (seul transport d'un anonyme) |
| **suppression WS** | `MessageHandler.handleMessageDelete` | **−1 : le message compte un message qui n'existe plus** |
| **suppression REST** | `broadcastMessageMutation` (les DEUX routes) | idem |

La ligne de suppression a longtemps manque : les quatre premiers appelants sont
tous des chemins d'ENVOI. Le lecteur voyait le message disparaitre pendant que sa
pastille continuait de le compter. Le decompte etait pourtant deja juste —
`getUnreadCountsForParticipants` filtre `deletedAt: null` — il ne manquait que de
le redemander.

**Regle** : tout chemin qui rend un message INVISIBLE a un destinataire (soft
delete, rappel, expiration, moderation) doit repousser la pastille, exactement
comme il repousse `emitConversationPreviewUpdate`.

Cote REST, la poussee vit dans `broadcastMessageMutation`, l'unique broadcaster
des cinq routes de mutation — donc **une seule fois** pour les DEUX transports
de suppression (`DELETE /messages/:id`, celui d'Android, et
`DELETE /conversations/:id/messages/:id`, celui du SDK iOS). Il n'y en a jamais
eu trois : les trois autres appelants sont des editions, et une edition ne
change aucun compte.

C'est le TYPE qui tient la regle, pas la vigilance : `authorId` est **requis**
sur `eventType: 'deleted'` et **absent** de `'edited'`. Un sixieme transport de
suppression ne compile pas sans nommer l'auteur.

---

## `read-status:updated` — une seule forme de diffusion, `broadcastReadStatus`

Les portes REST qui diffusent cet evenement passent TOUTES par
`socketio/broadcastReadStatus.ts`. Il y en a quatre, et elles en ont longtemps
porte quatre copies :

| Porte | Fichier |
|---|---|
| `POST /conversations/:id/mark-as-read` | `routes/message-read-status.ts` |
| `POST /conversations/:id/mark-as-received` | `routes/message-read-status.ts` |
| `POST /conversations/:cid/messages/:mid/delivery-receipt` | `routes/message-read-status.ts` |
| `POST /conversations/:id/mark-read` | `routes/conversations/messages.ts` |
| `POST /messages/:id/status` (heritee, aucun client connu) | `routes/messages.ts` |

Chaque copie a fini par deriver sur un point que rien ne mesurait — un
`Participant.id` servi dans un champ declare `User.id` (cycle 38), l'arriere de
l'acteur diffuse a toute la conversation (cycle 41), et la preference
`showReadReceipts` jamais consultee sur la derniere (cycle 42). **Ne pas ecrire
une copie de plus, meme correcte** : c'est le mecanisme qui a produit les trois.

Les trois proprietes que l'unite tient ENSEMBLE, et qu'aucune copie ne tenait
toutes :

1. **La preference decide de la DIFFUSION, jamais de la LECTURE.** Le curseur est
   avance par l'appelant AVANT d'entrer ici. Taire l'accuse ne doit jamais faire
   perdre a l'acteur la trace de ce qu'il a lu : `conversation:unread-updated`
   part sur les DEUX branches de `showReadReceipts`. La garde vivait autrefois au
   site d'appel, recopiee a chaque porte — et c'est ainsi qu'elle a manque a une.
2. **Deux payloads pour deux audiences.** `summary` decrit la conversation et va
   a tout le monde ; `lastReadAt` / `unreadCount` decrivent UNE personne et ne
   vont qu'a ses propres appareils, l'eventail l'excluant via `exceptRoom`.
3. **Deux identites, deux roles.** `actorUserId` (champ du contrat, `null` pour
   un anonyme) et `personalRoomKey = userId ?? participantId` (cle de room, qui
   ne l'est jamais).

Les emetteurs SOCKET du meme evenement — `MessageHandler.autoDeliverToOnlineRecipients`
et le drain hors ligne de `MeeshySocketIOManager` — n'empruntent PAS cette unite :
ils diffusent un `received` collectif, pour plusieurs destinataires a la fois, et
la liste des participants leur est deja acquise, la ou l'unite la re-interroge
pour construire son eventail. La brancher ajouterait une requete par message sur
le chemin d'envoi le plus chaud du systeme. **Ils tiennent donc la propriete 1
par alignement et non par appel** (cycle 45) : la preference y decide de la
DIFFUSION seule, l'etat de livraison est ecrit dans tous les cas. Les deux ont
gate l'ECRITURE jusqu'au cycle 45, ce qui faisait dependre l'etat du transport —
`showReadReceipts` etant reversible et le gate reel etant a la lecture
(`_loadReadReceiptOptOuts`, cinq lecteurs), l'arriere ressortait « jamais livre »
des la reactivation. Corollaire propre a ces deux sites : la diffusion NOMME un
acteur, qui doit lui-meme partager ses accuses — le `firstAcker` se choisit parmi
les destinataires marques, pas parmi les premiers venus.

---

## `read-status:updated` — l'evenement manque pendant une coupure n'est rejoue nulle part

`read-status:updated` n'est emis que par une ACTION d'accuse : un pair qui lit,
une remise automatique. Un socket coupe a cet instant ne le recoit jamais, et
rien ne le lui rejoue — la file de livraison hors ligne ne porte que des
messages et leurs mutations. La coche de l'expediteur reste donc figee sur sa
valeur d'avant la coupure, et les compteurs etant monotones cote client
(cycle 85), elle ne se repare pas toute seule : c'est un gel PERMANENT, pas un
retard.

Le rattrapage vit sur `conversation:join`
(`ConversationHandler._resyncReadStatusToSocket`), point de rattachement de
CHAQUE reconnexion des trois clients — web `_autoJoinLastConversation`, iOS et
Android re-joignent apres authentification. Le payload est celui qu'ils
traitent deja : **aucun changement client**.

Le web a EN PLUS son propre rattrapage REST (`use-conversation-messages-rq`,
relance sur le front montant `reconnectEpoch`), qui reconcilie les statuts PAR
MESSAGE. Les deux ne font pas double emploi et ne se contredisent pas : celui-ci
pousse le resume de la conversation vers les trois clients, celui-la detaille
message par message pour un seul. iOS et Android n'ont que celui-ci.

**`type: 'received'`, jamais `'read'`.** iOS (`ConversationSyncEngine`,
`NotificationCoordinator`) et Android ne remettent le compteur de non-lus a zero
que sur un `'read'` emis par SOI-MEME ; un rattrapage estampille `read` viderait
la pastille du rejoignant a chaque ouverture de conversation. `received` ne porte
que le `summary` agrege — meme contrat que la remise automatique en lot
(`MessageHandler.autoDeliverToOnlineRecipients`), qui est le precedent de cette
forme.

Le rattrapage ne peut pas faire RECULER une coche : les trois clients appliquent
le resume de facon monotone (`isStaleReceipt` web, `isBetterThan` iOS,
`deliveryRank` Android).

---

## `message:attachment-updated` — l'enrichissement asynchrone doit TROIS audiences

Whisper finit de transcrire une note vocale une a deux secondes apres l'envoi ;
NLLB+Chatterbox rendent l'audio traduit langue par langue, plus tard encore.
Chaque etape ecrit la piece jointe en base et diffuse un delta
`message:attachment-updated` (`emitAttachmentUpdated.ts`, appele par
`MeeshySocketIOManager._broadcastAttachmentUpdated`).

Ce delta doit **les memes trois audiences que toute mutation de conversation** :

| Audience | Canal | Ce qu'elle perdait |
|---|---|---|
| lecteurs DANS le fil | room `conversation:<id>` | rien — c'etait la seule servie |
| lecteurs sur la LISTE | rooms personnelles, chainees | iOS ne joint `conversation:<id>` qu'a l'**ouverture** du fil (`roomsToRejoinOnConnect`) : au lancement de l'app, un lecteur reste sur la liste n'est dans AUCUNE room de conversation |
| lecteurs HORS LIGNE | file de remise, `eventType: 'attachment-updated'` | le `message:new` mis en file a l'ENVOI porte la piece jointe **sans** transcription ni audio traduit — sans rejeu, la copie rejouee reste celle-la |

Le defaut etait de la meme classe que l'apercu de liste qui ne se retraduisait
jamais : le Prisme (« il s'applique a TOUT le contenu, transcriptions audio
comprises ») devenait fonction de la **route** du lecteur — avoir le fil ouvert
au moment ou Whisper a fini — et non de ses preferences de langue.

Deux points qui ne se devinent pas :

1. **`dedupKey` = l'id de la PIECE JOINTE**, pas du message. L'identite par
   defaut `(messageId, eventType)` ferait superseder l'enrichissement de la
   premiere piece jointe par celui de la seconde sur un message a deux audios.
   Par piece jointe, en revanche, la regle « le dernier payload gagne » est
   exactement la bonne : le payload porte l'etat COMPLET de la piece jointe.
2. **Le payload n'est PAS filtre par langue du destinataire**, contrairement a
   `message:new` (`filterMessagePayloadForLanguages`). Les clients REMPLACENT la
   carte de traductions de la piece jointe par celle que porte l'evenement (iOS
   `handleAttachmentUpdated`, web `use-socket-cache-sync`) : un sous-ensemble par
   lecteur EFFACERAIT les langues qu'un fetch REST anterieur avait mises en
   cache.

---

## `message:new` — le split `clientMessageId` (Phase 4 §6.2)

**Tout emetteur de `message:new` doit envoyer DEUX payloads**, jamais un seul :

| Destinataire | Payload | Pourquoi |
|---|---|---|
| `ROOMS.user(sender.userId)` — tous les appareils de l'expediteur | **avec** `clientMessageId` | c'est la cle primaire de la ligne optimiste. Sans elle, seule la reponse du transport peut la promouvoir a `.sent`. |
| `ROOMS.conversation(id)` `.except(ROOMS.user(sender.userId))` | **sans** (`stripClientMessageId`) | un pair n'a pas a apprendre l'espace d'ids optimistes de l'expediteur. |

Le `.except(...)` n'est pas cosmetique : sans lui un appareil de l'expediteur
present dans la room recoit **deux** `message:new`.

L'expediteur sans compte (invite de lien) n'a aucune `ROOMS.user(User.id)` a
adresser : une seule emission room-wide, cid-strippee. Meme regle pour le rejeu
hors ligne (`deliveryQueue.enqueue`) et pour tout enqueue de mutation — le corps
stocke est le corps DESTINATAIRE, identique a l'emission live.

Ne pas reecrire le retrait a la main : `stripClientMessageId(payload)`
(`socketio/utils/message-ack-shaping.ts`) est generique et **preservant**, donc
il ne re-elargit pas le type du payload — un `Record<string, unknown>` casse
l'emit type de `link:message:new`.

**Le piege est de croire que le contrat ne concerne que le transport socket.**
Il concerne les trois : `message:send` et le chemin REST/ZMQ, par le meme
diffuseur (`newMessage/broadcastNewMessage.ts`), et les deux routes de lien
(`routes/links/messages.ts`). Le chemin REST n'avait ni moitie du
contrat jusqu'au cycle 68 : le cid n'etait pas dans le payload **du tout**.
C'est pourtant le chemin de tout envoi non eligible au socket-first cote iOS —
piece jointe, DM chiffre, vue-unique, ephemere, message a effets
(`socketFirstEligible`, `ConversationViewModel.swift`). La garde que le client
avait ecrite exactement pour cette course (`MessagePersistenceActor`, branche
`0. clientMessageId` : « catches an echo that races ahead of
`applyEvent(.serverAck)` ») etait donc inatteignable — l'echo REST ne portait
jamais la cle sur laquelle elle indexe.

---

## Revocation de session — couper la socket, pas seulement la ligne en base

`disconnectRevokedSessions.ts` ferme **toutes** les sockets d'un utilisateur
apres que **toutes** ses sessions ont ete invalidees en base.

Une socket s'authentifie **une seule fois**, a la connexion, et n'est plus
jamais reverifiee. Invalider `UserSession` ne ferme donc rien : l'appareil
revoque continue de recevoir `message:new`, `conversation:updated` et tout le
reste, indefiniment. C'est ce qui se passait — `auth:session-revoked` etait
declare dans `packages/shared` et ecoute par le web, sans aucun emetteur cote
serveur.

**Deux appelants, et deux seulement :**

| Chemin | Raison emise |
|--------|--------------|
| `GET /auth/revoke-all-sessions` (lien « ce n'etait pas moi ») | `logout_all_devices` |
| `POST /auth/reset-password` | `password_changed` |

Tous deux invalident **chaque** session du compte, sans exception : « toutes les
sockets de `ROOMS.user(userId)` » est donc exactement l'ensemble revoque.

**Ne PAS y brancher `DELETE /sessions/:sessionId` ni `DELETE /sessions`.** Ces
deux-la epargnent une session, et rien ne permet aujourd'hui de savoir laquelle :
une socket enregistree s'authentifie avec le seul JWT, alors que
`UserSession.sessionToken` stocke le hash d'un autre jeton, opaque et longue
duree, qu'aucun client ne transmet au handshake. Les y brancher deconnecterait
l'appareil depuis lequel l'utilisateur fait le menage.

L'emission n'est pas le controle, la deconnexion l'est : `disconnect(true)`
ferme la connexion sous-jacente. L'event qui la precede est une courtoisie pour
qu'un client conforme purge sa session locale — un client modifie l'ignorerait.

---

## Maps de Connexion

### connectedUsers: Map<string, SocketUser>
**Clé:** userId (authentifié) ou sessionToken (anonyme)
**Valeur:** Objet SocketUser
```typescript
{
  id: string,           // userId réel
  socketId: string,     // Socket.IO ID
  isAnonymous: boolean,
  language: string,
  sessionToken?: string
}
```

### socketToUser: Map<string, string>
**Clé:** socketId
**Valeur:** userId ou sessionToken

### userSockets: Map<string, Set<string>>
**Clé:** userId
**Valeur:** Set de socketIds (multi-device support)

---

## Gestion des Utilisateurs Anonymes

### Identification
- **Clé dans connectedUsers:** sessionToken
- **Champ isAnonymous:** true
- **Source de données:** Table `AnonymousParticipant`

### Récupération du nom d'affichage
```typescript
const anonymousUser = await prisma.anonymousParticipant.findUnique({
  where: { sessionToken },
  select: { username: true, firstName: true, lastName: true }
});

const displayName = buildAnonymousDisplayName(anonymousUser);
// "Jean Dupont" ou "guest123" ou "Anonymous User"
```

---

## Monitoring et Métriques

### Statistiques disponibles
```typescript
getStats() {
  return {
    total_connections: number,      // Total depuis démarrage
    active_connections: number,     // Actuellement connectés
    messages_processed: number,     // Messages traités
    translations_sent: number,      // Traductions envoyées
    errors: number,                 // Erreurs rencontrées
    connected_users: number,        // Utilisateurs uniques
    active_sockets: number          // Sockets actifs
  };
}
```

### Logs structurés
```typescript
console.log('[AUTH] ✅ User authenticated:', userId);
console.error('[MESSAGE] ❌ Erreur:', error);
console.warn('[TYPING] ⚠️  No user found:', socketId);
```

---

## Tests

### Tests Unitaires (Recommandés)
```typescript
describe('AuthHandler', () => {
  let handler: AuthHandler;
  let mockPrisma: MockPrismaClient;

  beforeEach(() => {
    mockPrisma = createMockPrisma();
    handler = new AuthHandler({
      prisma: mockPrisma,
      // ... autres dépendances mockées
    });
  });

  it('should authenticate valid JWT', async () => {
    // Test logic
  });
});
```

### Tests d'Intégration
```typescript
describe('Socket.IO Integration', () => {
  let io: SocketIOServer;
  let client: Socket;

  beforeAll(async () => {
    // Setup server and client
  });

  it('should send and receive messages', async () => {
    // Test logic
  });
});
```

---

## Migration depuis l'Ancien Code

Pour migrer depuis l'ancien `MeeshySocketIOManager.ts`:

1. **Backup de l'ancien fichier**
   ```bash
   cp src/socketio/MeeshySocketIOManager.ts src/socketio/MeeshySocketIOManager.old.ts
   ```

2. **Remplacer le fichier principal**
   ```bash
   mv src/socketio/MeeshySocketIOManager.refactored.ts src/socketio/MeeshySocketIOManager.ts
   ```

3. **Vérifier les imports**
   - Aucun changement d'interface publique
   - Les méthodes `getStats()`, `disconnectUser()`, etc. restent identiques

4. **Tester en staging**
   ```bash
   npm run test:e2e
   npm run deploy:staging
   ```

Voir `REFACTORING_GUIDE.md` pour le guide complet.

---

## Bonnes Pratiques

### 1. Toujours utiliser les helpers
```typescript
// ✅ BON
const userId = extractJWTToken(socket);
const conversationId = await normalizeConversationId(id, prismaFindUnique);

// ❌ MAUVAIS
const userId = socket.handshake.auth.token;
const conversationId = data.conversationId; // Peut être identifier ou ObjectId
```

### 2. Gestion d'erreurs systématique
```typescript
try {
  // Logic
} catch (error) {
  console.error('[HANDLER] Erreur:', error);
  if (callback) callback({ success: false, error: 'User-friendly message' });
}
```

### 3. Validation des entrées
```typescript
const validation = validateMessageLength(content);
if (!validation.isValid) {
  return callback({ success: false, error: validation.error });
}
```

### 4. Préférences de confidentialité
```typescript
const shouldShow = await privacyService.shouldShowTypingIndicator(userId, isAnonymous);
if (!shouldShow) return; // Ne pas broadcaster
```

### 5. Mise à jour activité
```typescript
statusService.updateLastSeen(userId, isAnonymous); // Throttled à 5s
```

---

## Support

Pour toute question:
1. Consulter cette documentation
2. Examiner les commentaires inline dans le code
3. Comparer avec l'ancien fichier (`.old.ts`)
4. Créer une issue GitHub

---

**Dernière mise à jour:** 2026-02-17
**Version:** 3.0.0 (Constantes centralisees + Social)
