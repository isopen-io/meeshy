# Temps réel, second passage

9 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## temps-reel-complet-1 · Chaque accusé et chaque message envoyé dans un groupe recopie la liste des salles une fois par membre : le coût croît avec le carré de l'effectif

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (140e9c0cb96) · **Issue** : #26466

**Où** : `src/socketio/emitToConversationParticipants.ts:20-28`, `src/socketio/emitToConversationParticipants.ts:189-191`, `src/socketio/broadcastReadStatus.ts:877-884`, `src/socketio/emitConversationMemberCount.ts:44-57`, `src/socketio/flooredAudience.ts:270-311`, `src/socketio/messageNewByLanguage.ts:62`, `src/socketio/messageNewByLanguage.ts:73`, `src/socketio/messageNewByLanguage.ts:143-146`

**Vérifié dans le code** : services/gateway/src/socketio/emitToConversationParticipants.ts:187-190 : un seul io.to(rooms) en tableau ; même forme dans emitConversationMemberCount.ts (emitToRooms), broadcastReadStatus.ts (emitToRooms), flooredAudience.ts (targetWithout) et messageNewByLanguage.ts, avec garde sur le tableau vide.

### Preuve

Code : `for (const room of rooms.slice(1)) emitter = emitter.to(room);`. Dans socket.io 4.8.4 (dist/broadcast-operator.js), `to(room)` commence par `const rooms = new Set(this.rooms)` : chaque maillon recopie tous les précédents. `to()` accepte pourtant un tableau, ajouté en une seule copie.

Banc avec la vraie fonction et un vrai `Server` socket.io en mémoire (chain.ts, bun, machine chargée à 14 ; médianes) :
- 50 participants : 1,41 ms en chaîne, 0,16 ms en tableau
- 300 : 5,45 ms contre 0,22 ms
- 1 000 : 25,4 ms contre 0,32 ms
- 5 000 : 366 ms contre 1,4 ms
Le nombre de trames livrées est identique dans tous les cas.

Second banc, `broadcastReadStatus` réel, 1 000 membres et un lot de 200 messages, deux séries alternées : 948 et 1 064 ms en chaîne, 126 et 133 ms en tableau, pour 60 001 trames des deux côtés. Pour un seul accusé dans ce second banc : 5,4 ms contre 0,7 ms. Les temps absolus dépendent de la charge ; l'écart et sa croissance se retrouvent dans les deux bancs.

`emitMessageNewByLanguage` porte le même motif (3 000 sockets : 138 ms contre 4 ms), mais il ne tourne que si SOCKET_LANG_FILTER=true, ce qui n'est pas le défaut.

### Effet

Chaque message envoyé dans un groupe dont un destinataire est en ligne passe par `autoDeliverToOnlineRecipients`, puis `broadcastReadStatus`, puis cette boucle. Chaque lecture y passe aussi, une fois par message lu. Dans une conversation de 1 000 membres, chaque émission bloque la boucle d'événements de 5 à 25 ms : pendant ce temps, aucune autre requête ni aucun autre message n'est servi, pour personne.

### Correctif

1. `src/socketio/emitToConversationParticipants.ts`, élargir les deux types :
```ts
// avant
export interface ConversationRoomBroadcast {
  to(room: string): ConversationRoomBroadcast;
  except(room: string): ConversationRoomBroadcast;
  emit(...args: ServerEmitArgs): unknown;
}
export interface ConversationRoomEmitter {
  to(room: string): ConversationRoomBroadcast;
}
// après
export interface ConversationRoomBroadcast {
  to(room: string | string[]): ConversationRoomBroadcast;
  except(room: string | string[]): ConversationRoomBroadcast;
  emit(...args: ServerEmitArgs): unknown;
}
export interface ConversationRoomEmitter {
  to(room: string | string[]): ConversationRoomBroadcast;
}
```
2. Même fichier, fin de fonction :
```ts
// avant
let emitter = io.to(conversationRoom);
for (const room of rooms.slice(1)) emitter = emitter.to(room);
for (const room of excluded) emitter = emitter.except(room);
emitServerEvent(emitter, event, payload);
// après
const addressed = io.to(rooms);
emitServerEvent(excluded.size > 0 ? addressed.except([...excluded]) : addressed, event, payload);
```
`rooms[0]` est toujours la salle de la conversation, donc le tableau n'est jamais vide.
3. `src/socketio/emitConversationMemberCount.ts`, `emitToRooms` :
```ts
// après
if (rooms.length === 0) return;
emitServerEvent(io.to([...rooms]), event, payload);
```
4. `src/socketio/broadcastReadStatus.ts`, `emitToRooms` interne :
```ts
// après
if (rooms.length === 0) return;
io.to([...rooms]).emit(SERVER_EVENTS.READ_STATUS_UPDATED, payload);
```
5. `src/socketio/flooredAudience.ts` : typer `ExcludingTarget` avec `except(room: string | string[]): T`, puis remplacer la dernière ligne de `targetWithout` par `return target.except([...exceptRooms]);`.
6. `src/socketio/messageNewByLanguage.ts` : typer les deux `to` en `string | string[]`, puis remplacer les trois lignes `firstSid`/`restSids` par `io.to([...group.socketIds]).emit(SERVER_EVENTS.MESSAGE_NEW, filtered);`. Garder le `continue` sur groupe vide.

ATTENTION : ne jamais appeler `io.to([])`. Un tableau vide n'adresse pas personne, il adresse TOUT LE MONDE. Les gardes `length === 0` sont donc obligatoires.

### Pourquoi cette solution

Une seule copie au lieu de N : 25,4 ms contre 0,32 ms à 1 000 membres, sans aucun changement sur le fil. Socket.IO dédoublonne les sockets de la même façon pour un tableau que pour une chaîne. Écarté : un cache d'opérateurs par conversation, qui ajouterait une invalidation à tenir pour un gain que le tableau donne déjà.

### Témoin à écrire

`src/__tests__/unit/socketio/emitToConversationParticipants.test.ts`, nouveau témoin : pour 1 000 participants, `expect(to).toHaveBeenCalledTimes(1)` et `expect([to.mock.calls[0][0]].flat()).toHaveLength(1001)`. Rouge avant : 1 001 appels.

Témoins à adapter, car leurs doubles de `to`/`except` ne lisent qu'une chaîne : ce même fichier (remplacer `to.mock.calls.map((c) => c[0])` par `to.mock.calls.flatMap((c) => [c[0]].flat())`), `src/socketio/__tests__/emitAttachmentUpdated.test.ts`, `src/__tests__/unit/routes/conversation-update-fanout.test.ts`, `src/__tests__/unit/routes/participants-batch-add.test.ts`, `src/__tests__/unit/routes/conversations/ban.test.ts`, `leave.test.ts` et `ban-departed-member.test.ts` du même dossier, `src/__tests__/unit/routes/read-status-anonymous-participant.test.ts`, et les suites `src/socketio/__tests__/broadcastReadStatus.*.test.ts`. La forme à recopier existe dans `post-contenu-separe-20430.test.ts:138` : `to: (r: string | string[]) => operateur([...rooms, ...[r].flat()], exclues)`.

### Risque et compatibilité

Aucun changement pour les clients : mêmes destinataires, même charge, même nombre de trames (vérifié au banc). Le risque est dans les doubles de test qui lisent une chaîne, et dans l'oubli d'une garde de tableau vide.

---

## temps-reel-complet-2 · Poser une réaction sur un message charge toutes les lignes de participants de la conversation pour en vérifier une seule

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (455df3cb448) · **Issue** : #26455

**Où** : `src/services/ReactionService.ts:122-171`, `src/services/ReactionService.ts:223`, `src/services/ReactionService.ts:274`

**Vérifié dans le code** : services/gateway/src/services/ReactionService.ts:172 : la lecture des participants est bornée à la ligne de l'auteur (id: participantId) et à deux colonnes (id, userId).

### Preuve

`addReaction` fait `message.findUnique({ include: { conversation: { include: { participants: { where: PARTICIPATION_VIVANTE } } } } })`. Le tableau ne sert que deux fois : ligne 223, `participants.some(p => p.id === participantId)`, et ligne 274, `participants.find((p) => p.id === participantId)?.userId`. Une seule ligne et deux colonnes suffisent.

Mesure sur MongoDB, 2 000 participants, 5 passages alternés, médianes, avec la même requête réduite à `isActive: true` :
- avant : 2 000 lignes, 98 ms dont 81 ms de processeur
- après : 1 ligne, 7,9 ms dont 4,9 ms de processeur

Fichier hors de ma liste, atteint en suivant `ReactionHandler`. `AttachmentReactionService` n'a pas ce défaut.

### Effet

Dans une conversation de 2 000 membres, chaque emoji posé occupe le processeur de la passerelle environ 80 ms. Dix personnes qui réagissent à la même annonce retardent tous les autres utilisateurs de près d'une seconde.

### Correctif

`src/services/ReactionService.ts`, dans la lecture du message de `addReaction` :
```ts
// avant
conversation: {
  include: {
    participants: { where: PARTICIPATION_VIVANTE }
  }
}
// après
conversation: {
  include: {
    participants: {
      where: { ...PARTICIPATION_VIVANTE, id: participantId },
      select: { id: true, userId: true },
    },
  },
}
```
Les lignes 223 et 274 ne changent pas. Garder `userId` dans le `select` : la ligne 274 s'en sert pour créditer l'auteur de la réaction.

### Pourquoi cette solution

Le coût ne dépend plus de la taille du groupe. La règle d'accès est la même, posée par la base au lieu d'être rejouée en mémoire. Écarté : une requête séparée sur `participant`, qui ajouterait un aller-retour.

### Témoin à écrire

`src/services/__tests__/ReactionService.livingParticipation.test.ts` : asserter que `message.findUnique` reçoit `include.conversation.include.participants.where` contenant `id: PARTICIPANT_ID`. Rouge avant : `where` ne contient que `PARTICIPATION_VIVANTE`. La ligne 160 de cette suite recopie l'ancienne forme et doit suivre. Garder les témoins existants : participant banni ou parti refusé, participant vivant accepté.

### Risque et compatibilité

Faible : même refus « User is not a participant of this conversation » quand la ligne manque. Si un double de test rend toujours tous les participants, il reste compatible.

---

## temps-reel-complet-3 · Lire un lot de messages envoie à tout le groupe un accusé par message, alors que seul l'auteur de chaque message s'en sert

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (14f88ccc6be) · **Issue** : #26475

**Où** : `src/socketio/broadcastReadStatus.ts:840-925`, `src/routes/conversations/receipts-contracts.ts:31`, `src/socketio/senderBacklogRead.ts:53`, `src/socketio/drainDeliveryReceipt.ts:328`

**Vérifié dans le code** : services/gateway/src/socketio/broadcastReadStatus.ts:853 et socketio/receiptLotAudience.ts:28 : dans un lot, l'accusé d'un message va à son auteur et à qui tient le fil ouvert ; seul le dernier va à tous. Un petit lot (moins de 100 copies évitées) garde l'envoi à tous, par choix écrit.

### Preuve

La boucle `for (const summary of summaries)` appelle `emitToConversationParticipants` avec `participants: activeParticipants` pour chaque message du lot, jusqu'à 200.

Banc avec la vraie fonction, une seule lecture d'un seul membre, lot de 200 (le maximum) :
- 50 membres, 30 connectés : 6 001 trames
- 300 membres, 100 connectés : 20 001 trames
- 1 000 membres, 300 connectés : 60 001 trames
Le nombre est exactement messages × connectés + 1, donc un lot de 10 dans le dernier cas donne 3 001 trames.

Les trois clients n'appliquent ce résumé qu'à leurs PROPRES messages : iOS `ConversationSyncEngine+Socket.swift` (`messages[index].isMe else return`), Android `MessageRepository.applyReadStatusSummary` (reçoit `currentUserId`), web `checkStatusOf` (rend `null` pour le message d'autrui). La seule autre utilité est une feuille « infos du message » ouverte à cet instant.

### Effet

Un membre qui ouvre une conversation de groupe avec un gros arriéré réveille la radio de tous les autres une fois par message, pour un événement qu'ils jettent. Le coût se multiplie par le nombre de lecteurs. Je n'ai pas mesuré la taille habituelle d'un lot en production.

### Correctif

Appliquer d'abord le constat sur la chaîne de salles.

1. `src/socketio/broadcastReadStatus.ts`, ajouter près de `withoutReadCounters` :
```ts
/** La salle de l'auteur de chaque message d'un lot. Illisible : carte vide, donc l'éventail entier, comme avant. */
async function authorRoomByMessage(
  prisma: ReadStatusBroadcastDeps['prisma'],
  messageIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (messageIds.length < 2) return new Map();
  try {
    const rows = await prisma.message.findMany({
      where: { id: { in: [...messageIds] } },
      select: { id: true, senderId: true, sender: { select: { userId: true } } },
    });
    return new Map(rows.flatMap((row) => {
      const key = row.sender?.userId ?? row.senderId;
      return key ? [[row.id, ROOMS.user(key)] as const] : [];
    }));
  } catch (error) {
    logger.warn('lot authors unreadable — every receipt goes to the whole audience', { error });
    return new Map();
  }
}
```
2. Juste avant la boucle :
```ts
const authorRooms = await authorRoomByMessage(
  prisma,
  summaries.flatMap((summary) => (summary.messageId ? [summary.messageId] : [])),
);
const audienceRooms = new Set(activeParticipants.map((p) => ROOMS.user(p.userId ?? p.id)));
```
3. Remplacer `for (const summary of summaries) {` par :
```ts
for (const [index, summary] of summaries.entries()) {
```
4. Dans le `try`, après la déclaration de `masked` et avant `emitToConversationParticipants({` :
```ts
const silenced = [
  ...(actorReadSync ? [ROOMS.user(personalRoomKey)] : []),
  ...readersWithheld, ...readMasked, ...bloodRooms, ...unaware,
];
const isLast = index === summaries.length - 1;
const authorRoom = isLast || !summary.messageId ? undefined : authorRooms.get(summary.messageId);
if (authorRoom !== undefined) {
  if (!audienceRooms.has(authorRoom)) continue;
  if (!silenced.includes(authorRoom)) io.to(authorRoom).emit(SERVER_EVENTS.READ_STATUS_UPDATED, peerPayload);
  else if (readMasked.includes(authorRoom) && !unaware.includes(authorRoom)) emitToRooms([authorRoom], masked);
  continue;
}
```
5. Passer `exceptRooms: silenced` à l'appel existant. Le DERNIER résumé du lot garde l'éventail complet et la version de l'acteur, exactement comme aujourd'hui.
6. Importer `participantUserRooms` n'est pas nécessaire ; ne pas retirer le test `audienceRooms.has` : il empêche d'écrire à un auteur qui a quitté la conversation.

### Pourquoi cette solution

Pour 1 000 membres, 300 connectés et un lot de 200, on passe de 60 001 trames à environ 500 (199 vers les auteurs, à raison d'un appareil chacun, plus un éventail de 301) : chiffre calculé, non mesuré. Coût ajouté : une lecture par identifiants, seulement quand le lot a au moins deux messages. Écarté : un nouvel événement portant tout le lot, qui demanderait une version des trois clients.

### Témoin à écrire

`src/socketio/__tests__/broadcastReadStatus.perMessage.test.ts` : fournir `prisma.message.findMany` qui nomme deux auteurs pour M1 et M2, lire [M1, M2, M3], puis asserter que M1 et M2 ne partent que vers la salle de leur auteur et que M3 part vers tout l'éventail. Rouge avant : trois éventails complets. Ajouter : auteur parti (rien ne lui est envoyé), auteur qui retient ses accusés de lecture (version masquée), lecture des auteurs en échec (trois éventails, comme avant). Les témoins actuels n'ont pas de `prisma.message` : ils passent par le repli et doivent rester verts.

### Risque et compatibilité

Sur le web, une feuille « infos » ouverte sur le message d'un autre, au milieu d'un lot, ne se rafraîchit plus en direct ; elle est juste à l'ouverture. Les règles d'accusés masqués, de lien Sang et de messages masqués sont sensibles : faire relire ce lot par `auditeur-adversarial`.

---

## temps-reel-complet-4 · Publier un post, un statut ou une story encode et publie la charge entière une fois par destinataire, même absent

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (c4a6ee72e13) · **Issue** : #26460

**Où** : `src/socketio/handlers/socialEmissionCore.ts:245-256`, `src/socketio/handlers/socialEmissionCore.ts:494-498`, `src/socketio/handlers/SocialEventsHandler.ts:107`

**Vérifié dans le code** : services/gateway/src/socketio/handlers/socialEmissionCore.ts:252 et :491-492 : une seule émission vers toutes les salles en tableau, avec garde sur la liste vide ; la boucle par destinataire a disparu.

### Preuve

`for (const room of audienceRooms) { emitServerEvent(this.exceptSeparated(room, companionSilenced), event, audiencePayload); }`. Dans socket.io-adapter 2.5.9, `broadcast()` appelle `_encode(packet)` AVANT de regarder si la salle est occupée. Dans @socket.io/redis-adapter 8.3.0, `broadcast()` encode encore une fois puis fait un `publish` par émission.

Banc avec la vraie classe `SocialEmissionCore`, charge de 8 792 octets, 50 personnes connectées dans chaque cas (adaptateur mémoire) :
- 200 destinataires : 201 encodages, 50 trames
- 1 000 : 1 001 encodages, 63 ms
- 5 000 : 5 001 encodages, 230 ms
La même diffusion en une seule émission : 1 encodage, les mêmes 50 trames, 1 à 5 ms.

`COMMUNITY_AUDIENCE_LIMIT` vaut 5 000. La branche juste au-dessus (:488-493) regroupe déjà les salles.

### Effet

Un post dans une communauté de 5 000 membres bloque la passerelle environ un quart de seconde, et envoie 5 001 messages à Redis quand l'adaptateur Redis est branché, soit environ 44 Mo pour une charge de 9 Ko. Le coût suit le nombre de membres, pas le nombre de présents.

### Correctif

`src/socketio/handlers/socialEmissionCore.ts`.

1. Fin de `emitPostToAudience` :
```ts
// avant
} else {
  for (const room of audienceRooms) {
    emitServerEvent(this.exceptSeparated(room, companionSilenced), event, audiencePayload);
  }
}
// après
} else if (audienceRooms.length > 0) {
  emitServerEvent(this.exceptSeparated(audienceRooms, companionSilenced), event, audiencePayload);
}
```
La condition `length > 0` est OBLIGATOIRE : `io.to([])` diffuse à tout le monde, ce qui publierait un post privé à toute la plateforme.

2. `emitToFriends` :
```ts
// avant
const targetIds = [...friendIds, authorId];
for (const id of targetIds) {
  emitServerEvent(this.io.to(ROOMS.feed(id)), event, data);
}
// après
emitServerEvent(this.io.to([...friendIds, authorId].map((id) => ROOMS.feed(id))), event, data);
```
Ce tableau contient toujours l'auteur, donc il n'est jamais vide.

### Pourquoi cette solution

Un encodage et une publication Redis au lieu de N, pour les mêmes trames livrées. `feed:<id>` ne contient que les sockets du compte (`join-personal-rooms.ts:154`), donc regrouper ne change pas qui reçoit. Écarté : ne viser que les destinataires connectés, ce qui obligerait à connaître la présence sur les autres nœuds.

### Témoin à écrire

`src/__tests__/unit/SocialEventsHandler.test.ts` : pour trois amis, asserter une seule émission d'audience dont les salles, aplaties, sont exactement celles des trois amis. Rouge avant : trois émissions. Ajouter le témoin de sûreté : audience vide (post ONLY sans destinataire) ⇒ une seule émission, vers la salle de l'auteur, et jamais `to([])`. Adapter les lignes 141-144 et 178-184, qui comptent un `to()` par ami. `src/socketio/handlers/__tests__/SocialEventsHandler.test.ts` lit déjà les deux formes.

### Risque et compatibilité

Le seul vrai danger est l'oubli de la garde de tableau vide, qui serait une fuite de confidentialité : le témoin « audience vide » est donc à écrire en premier. Rien ne change pour les clients.

---

## temps-reel-complet-5 · Rafraîchir l'aperçu d'un seul lecteur charge tous les membres de la conversation, et une traduction arrivée en retard les charge pour rien

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (bdd324dce23) · **Issue** : #26456

**Où** : `src/socketio/emitConversationPreviewUpdate.ts:300-340`, `src/services/messaging/personalPreviewRefresh.ts:75`, `src/routes/conversations/messages-view-once.ts:183`, `src/socketio/deliverTextTranslation.ts:520`

**Vérifié dans le code** : services/gateway/src/socketio/emitConversationPreviewUpdate.ts:241-262 (readPreviewSources) : le dernier message est vérifié avant toute lecture de membres, et la requête des participants porte le lecteur visé.

### Preuve

La requête `participant.findMany({ where: { conversationId, ...PARTICIPATION_VIVANTE }, select: PREVIEW_PARTICIPANT_SELECT })` part sans la portée demandée ; le lecteur visé n'est isolé qu'ensuite, en mémoire, par `participants.filter(...)`. Et la sortie `if (scope?.onlyIfLatestIs != null && storedLatest?.id !== scope.onlyIfLatestIs) return;` arrive après cette lecture.

Banc avec la vraie fonction sur MongoDB, 2 000 membres, 5 passages alternés, médianes :
- `onlyForReaderUserId` aujourd'hui : 698 ms (109 ms de processeur)
- avec `userId` dans le `where` : 22 ms (12 ms de processeur)
- `onlyIfLatestIs` périmé, donc rien à émettre : 785 ms (109 ms de processeur)
Machine chargée : retenir l'écart, pas les valeurs absolues.

### Effet

Ouvrir un média à vue unique attend ce calcul AVANT la réponse HTTP (`await emitViewOnceConsumedPreview`) : dans un grand groupe, le geste semble figé. « Supprimer pour moi » et « vider l'historique » le paient à chaque conversation. Une traduction qui arrive après un message plus récent lit tout le groupe puis s'arrête sans rien envoyer.

### Correctif

`src/socketio/emitConversationPreviewUpdate.ts`, remplacer le bloc `const [participants, storedLatest] = await Promise.all([...])` et le `return` qui le suit par :
```ts
const readLatest = () =>
  withOrphanedSenderRepair({ prisma: realPrisma, conversationIds: [conversationId] }, () =>
    prisma.message.findFirst({
      where: withoutCaptureNotices({ conversationId, deletedAt: null }),
      orderBy: { createdAt: 'desc' },
      select: PREVIEW_MESSAGE_SELECT,
    })
  ) as Promise<PreviewMessage | null>;

const onlyIfLatestIs = scope?.onlyIfLatestIs;
const checkedLatest = onlyIfLatestIs != null ? await readLatest() : undefined;
if (onlyIfLatestIs != null && checkedLatest?.id !== onlyIfLatestIs) return;

const [participants, storedLatest] = await Promise.all([
  prisma.participant.findMany({
    where: {
      conversationId,
      ...PARTICIPATION_VIVANTE,
      ...(scope?.onlyForReaderUserId != null ? { userId: scope.onlyForReaderUserId } : {}),
      ...(scope?.onlyForReaderParticipantId != null ? { id: scope.onlyForReaderParticipantId } : {}),
    },
    select: PREVIEW_PARTICIPANT_SELECT,
  }),
  checkedLatest !== undefined ? checkedLatest : readLatest(),
]);
```
Conserver les commentaires existants sur `id` et sur l'avis de capture (#9630), et garder le filtre `scoped` : il ne coûte plus rien et protège si la base rend plus que prévu.

### Pourquoi cette solution

Lire un membre au lieu de tous : 698 ms contre 22 ms à 2 000 membres. L'index `[conversationId, userId, sessionTokenHash]` sert la requête par lecteur. Coût : quand la traduction est bien celle du dernier message, les deux lectures se suivent au lieu d'être parallèles, soit quelques millisecondes. Écarté : un cache des participants, qui servirait un départ ou un bannissement en retard.

### Témoin à écrire

`src/socketio/__tests__/emitConversationPreviewUpdate.test.ts` : (a) avec `onlyForReaderUserId`, asserter que `participant.findMany` reçoit `where.userId` ; rouge avant : le champ est absent. (b) avec `onlyIfLatestIs` d'un message qui n'est plus le dernier, asserter que `participant.findMany` n'est jamais appelé ; rouge avant : un appel. Garder le témoin du lecteur parti : rien n'est émis.

### Risque et compatibilité

Faible. Un double de test qui compte les appels dans un ordre précis peut demander un ajustement. Aucun effet sur les clients.

---

## temps-reel-complet-6 · Les liens de partage et les jetons de parrainage n'ont pas d'index sur les champs par lesquels on les cherche

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26461

**Où** : `src/services/conversations/shareLinkClosure.ts:28-36`, `src/services/conversations/orphanedSalonLinks.ts:22`, `src/socketio/deleteShareLinksRevokingGuests.ts:39`, `src/routes/links/user.ts:78-81`, `src/services/referrals/referralFunnel.ts:92`

**Vérifié dans le code** : packages/shared/prisma/schema.prisma:1069 : le modèle ConversationShareLink n'a aucun @@index, AffiliateToken non plus ; la migration 2026-12-26-hot-read-indexes.mongodb.js ne cite ni l'un ni l'autre.

### Preuve

`packages/shared/prisma/schema.prisma` : `ConversationShareLink` n'a que `linkId @unique` et `identifier @unique`. `AffiliateToken` n'a que `token @unique`.

`explain('executionStats')` sur 8 000 liens :
- `{conversationId, isActive}` : COLLSCAN, 8 000 documents examinés pour 4 rendus ; avec l'index, IXSCAN, 4 examinés
- `{createdBy}` : COLLSCAN, 8 000 examinés pour 4 rendus ; avec l'index, IXSCAN, 4 examinés

Pour `AffiliateToken`, constat par lecture du schéma et de la requête seulement, sans mesure.

### Effet

Fermer une conversation, supprimer ses liens ou ouvrir « mes liens » relit toute la collection. Invisible avec quelques centaines de liens, mais le coût grandit avec chaque lien créé par n'importe qui.

### Correctif

`packages/shared/prisma/schema.prisma` :
```prisma
model ConversationShareLink {
  // ... champs inchangés
  @@index([conversationId, isActive])
  @@index([createdBy, createdAt])
}

model AffiliateToken {
  // ... champs inchangés
  @@index([createdBy])
}
```
Puis `cd packages/shared && npx prisma generate --generator client`. Créer les index sur staging par la voie habituelle du dépôt. En production, attendre l'accord du porteur, comme pour toute évolution de base.

### Pourquoi cette solution

4 documents lus au lieu de 8 000. Trois index sur des collections peu écrites coûtent très peu. L'index mesuré pour le créateur était `{createdBy}` seul ; `[createdBy, createdAt]` a le même préfixe et sert en plus la pagination de `routes/links/user.ts` par date.

### Témoin à écrire

`packages/shared`, nouveau test `__tests__/share-link-indexes.test.ts` : lire `schema.prisma` et asserter que le bloc `model ConversationShareLink` contient `@@index([conversationId, isActive])` et `@@index([createdBy, createdAt])`, et que `model AffiliateToken` contient `@@index([createdBy])`. Rouge avant : aucun des trois n'existe.

### Risque et compatibilité

Ajout d'index seulement : aucune donnée ni aucun client touché.

### Correction apportée par la contre-vérification

Ajouter au schéma `@@index([conversationId, isActive])` et `@@index([createdBy, createdAt])` sur ConversationShareLink, `@@index([createdBy])` sur AffiliateToken, ET les trois entrées au tableau `specs` de packages/shared/prisma/migrations/2026-12-26-hot-read-indexes.mongodb.js (ou un nouveau script daté du même modèle). Mettre à jour EXPECTED et EXISTING dans src/__tests__/unit/migrations/hot-read-indexes-migration.test.ts. En production, le script attend le feu vert du porteur.

---

## temps-reel-complet-7 · Une panne en créditant un participant d'un appel prive de crédit tous les participants suivants

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26477

**Où** : `src/services/calls/callEngagementCredits.ts:133-141`, `src/services/calls/callEngagementCredits.ts:148-161`

**Vérifié dans le code** : services/gateway/src/services/calls/callEngagementCredits.ts:135-141 : la boucle des crédits n'a toujours aucun try/catch par personne ; la première erreur arrête les suivantes.

### Preuve

La boucle `for (const credit of credits) { if (!(await claim.claim(...))) continue; await engagement.recordActivity(...); ... }` n'isole pas chaque crédit : la première exception en sort, et `callEngagementCrediter` ne fait que la journaliser.

Exécution de la vraie fonction, trois participants, panne passagère sur le premier (m3.mts) : après l'appel, aucun crédit pour personne. En appelant la fonction une seconde fois, les participants 2 et 3 sont crédités, pas le premier, dont la réservation est déjà consommée. Rien dans le code ne fait ce second appel automatiquement : les trois appelants sont dans `CallService.ts` (2786, 2828, 2839), aux fins d'appel.

### Effet

Dans un appel de groupe, un incident de base bref sur le premier crédit fait perdre à tous les autres leurs points d'appel et de durée, sans rattrapage.

### Correctif

`src/services/calls/callEngagementCredits.ts`, fin de `creditCallEngagement` :
```ts
// après
const failures: unknown[] = [];
for (const credit of credits) {
  try {
    if (!(await claim.claim(credit.userId, credit.operationKey, callCreditBucket(callId), 1))) continue;
    await engagement.recordActivity(credit.userId, credit.operationKey, options);
    for (let slice = 0; slice < credit.minuteSlices; slice += 1) {
      await engagement.recordActivity(credit.userId, 'conversation.call_minutes', options);
    }
  } catch (error) {
    failures.push(error);
  }
}
if (failures.length > 0) throw failures[0];
```
Le `throw` final garde le journal actuel (`onError`). Le crédit de la personne en panne reste perdu : c'est le même défaut de réservation que celui déjà relevé dans DuoService, à traiter avec lui.

### Pourquoi cette solution

Une panne ne coûte plus que le crédit concerné. Écarté : `Promise.all`, qui mettrait en concurrence des écritures sur des compteurs déjà disputés.

### Témoin à écrire

`src/services/calls/__tests__/callEngagementCredits.test.ts` : trois participants, `recordActivity` rejette pour le premier ; asserter que les deuxième et troisième sont crédités et que la promesse rejette toujours. Rouge avant : aucun crédit.

### Risque et compatibilité

Très faible : l'ordre et les montants ne changent pas, et l'erreur remonte toujours.

**À coordonner avec** : voisin de l'entrée connue sur DuoService (crédit perdu après la réservation), fichier différent

---

## temps-reel-complet-8 · Un participant qui quitte l'appel pendant qu'il enregistre son écran reste en mémoire jusqu'au redémarrage du serveur

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26465

**Où** : `src/socketio/call-screenshot-end.ts:29-36`, `src/socketio/call-client-reports.ts:260-268`

**Vérifié dans le code** : services/gateway/src/socketio/call-screenshot-end.ts:29-35 : openRecordings est toujours un Set, vidé seulement par la fin d'enregistrement du même participant.

### Preuve

`openRecordings` est un `Set` porté par une instance unique du processus (`export const screenshotEndRelay = createScreenshotEndRelay()`). La seule suppression du fichier est `else openRecordings.delete(key)`, sur réception d'un « fin d'enregistrement » du même participant. Une recherche sur tout `src` ne montre qu'un appelant (`call-client-reports.ts:260`), et aucun nettoyage au départ, à la déconnexion ni à la fin d'appel.

### Effet

Une clé d'une cinquantaine de caractères reste par enregistrement interrompu : fuite réelle mais très lente. Effet visible : si la personne revient dans le même appel et prend une simple capture, la fin synthétique n'est pas envoyée, et l'alerte « enregistre son écran » reste allumée chez les anciens clients.

### Correctif

`src/socketio/call-screenshot-end.ts` :
```ts
// avant
const openRecordings = new Set<string>();
// ...
if (isCapturing) openRecordings.add(key);
else openRecordings.delete(key);
return;
// après
const openRecordings = new Map<string, number>();
const dropAbandoned = (now: number): void => {
  for (const [openKey, since] of openRecordings) {
    if (now - since <= RECORDING_MEMORY_MS) return;
    openRecordings.delete(openKey);
  }
};
// ...
openRecordings.delete(key);
if (isCapturing) {
  const now = Date.now();
  dropAbandoned(now);
  openRecordings.set(key, now);
}
return;
```
En tête de fichier : `const RECORDING_MEMORY_MS = 12 * 60 * 60 * 1000;`. Une `Map` garde l'ordre d'insertion, donc la boucle s'arrête à la première entrée récente. `openRecordings.has(key)` plus bas reste valable.

### Pourquoi cette solution

La mémoire est bornée sans toucher aux nombreux chemins de fin d'appel. Écarté : un nettoyage au départ de l'appel, plus précis, mais à brancher sur chaque sortie (raccrochage, coupure, expulsion, délai) au risque d'en oublier une.

### Témoin à écrire

Nouveau `src/socketio/__tests__/call-screenshot-end.test.ts`, avec horloge factice : A commence un enregistrement et ne le termine pas ; 13 h plus tard, B en commence un ; A prend une capture ; après le délai, asserter que `emitEnd` de A est appelé une fois. Rouge avant : jamais appelé. Ajouter : enregistrement de A en cours depuis une minute ⇒ `emitEnd` non appelé.

### Risque et compatibilité

Un enregistrement continu de plus de 12 h pourrait voir son alerte éteinte chez un ancien client. L'effet visible au retour dans le même appel avant 12 h n'est pas corrigé par cette borne ; seul un nettoyage au départ le ferait.

---

## temps-reel-complet-9 · Un compteur de qualité de traduction peut être perdu quand plusieurs signalements tombent en même temps

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26467

**Où** : `src/services/translation-quality/TranslationQualityCounters.ts:104-125`

**Vérifié dans le code** : services/gateway/src/services/translation-quality/TranslationQualityCounters.ts:119 : seule la violation d'unicité est rejouée ; un conflit d'écriture part encore dans onError et l'incrément est perdu.

### Preuve

`add().catch((error) => (isUniqueViolation(error) ? add() : Promise.reject(error)))` ne rejoue que la violation d'unicité. Un conflit d'écriture (P2034) part dans `this.onError(error)` et l'incrément disparaît. Tous les signalements d'une même paire de langues, un même jour, visent le même document.

Essais réels sur MongoDB avec la vraie classe, de 10 à 60 signalements simultanés : 37 essais en tout, UN SEUL avec perte (61 signalements, 37 inscrits, 24 erreurs P2034). Les 36 autres n'ont rien perdu, et je n'ai pas pu reproduire la perte à volonté : le défaut existe, mais il est rare.

### Effet

Les chiffres qui doivent décider quand réactiver la traduction automatique (#26321) peuvent être un peu trop bas, surtout pour les paires les plus utilisées. Aucun effet visible pour un utilisateur.

### Correctif

`src/services/translation-quality/TranslationQualityCounters.ts` :
```ts
// en tête
import { withRetry } from '../MessageMediaConsumptionService';
// avant
await add().catch((error: unknown) => (isUniqueViolation(error) ? add() : Promise.reject(error)));
// après
await withRetry(() => add().catch((error: unknown) => (isUniqueViolation(error) ? add() : Promise.reject(error))));
```
`withRetry` existe déjà, rejoue uniquement P2034, trois fois, avec une attente croissante. `EngagementService` l'importe de la même façon.

### Pourquoi cette solution

Réutilise l'outil du dépôt, sans coût quand il n'y a pas de conflit. Écarté : `$runCommandRaw` avec `$inc`, atomique mais qui contourne le typage pour un compteur statistique.

### Témoin à écrire

Nouveau `src/services/translation-quality/__tests__/TranslationQualityCounters.conflict.test.ts` : `upsert` rejette une fois avec `{ code: 'P2034' }` puis réussit ; asserter deux appels et `onError` jamais appelé. Rouge avant, à coup sûr : un appel, et `onError` appelé.

### Risque et compatibilité

Quasi nul : au pire quelques centaines de millisecondes d'attente sur un écrit de statistique.

### Correction apportée par la contre-vérification

Même emballage, avec `import { withRetry } from '../../utils/write-conflict-retry';`. Le reste du correctif est bon : cette fonction rejoue seulement P2034, trois essais. Vérifier que ce fichier est committé avant ou avec ce lot.

**À coordonner avec** : même famille que l'entrée connue sur P2034 et les réactions, fichier différent
