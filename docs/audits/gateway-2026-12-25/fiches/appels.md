# Appels

12 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## appels-1 · L'onglet « Manqués » du journal d'appels répond 500 à tout lecteur dès qu'un seul appel existe en base

**Gravité** : critique · **Effort** : M · **État au 2026-12-25** : corrigé (1bbfc207626) · **Issue** : #26465

**Où** : `src/services/calls/callHistoryList.ts:43`, `src/services/calls/callHistoryList.ts:78`, `src/routes/calls-consultation.ts:476`

**Vérifié dans le code** : services/gateway/src/services/calls/callHistoryList.ts:82-119 : la portée du journal et l'onglet « Manqués » filtrent par identifiants, plus aucun where du journal ne traverse une relation.

### Preuve

Prouvé en HTTP sur la passerelle compilée, avec un vrai MongoDB 8.0.40 et un compte réel : avant tout appel, GET /calls/history?filter=missed rend 200 ; après POST /calls puis DELETE /calls/:id, filter=all rend 200 avec la ligne et filter=missed rend 500 « Failed to get call history ». Journal serveur : Prisma P2010, code 17124, « The argument to $size must be an array, but was of type: null ».

Cause isolée par ablation. Le where porte DEUX filtres sur la relation `conversation` : `conversation.participants.some` (journalAccess) et `conversation.type != 'direct'` (missedByReader). Prisma produit deux `$lookup` avec le même alias « CallSessionToConversation » ; le second écrase le premier, dont le champ imbriqué `ConversationToParticipant` disparaît. Chaque filtre seul passe, les deux ensemble échouent.

Le diagnostic de #22268 (« la clé invitedUserIds est absente ») n'explique donc pas la panne : elle se produit sur des sessions qui portent toutes leurs clés. Le témoin callHistoryMissedLegacyInvited.test.ts utilise le double helpers/mongo-where.ts, qui ne reproduit pas la collision d'alias.

Là où la requête d'origine passait (portée réduite aux identifiants lisibles), elle perdait encore des appels manqués : 37 lignes absentes sur 28 journaux différents, parmi 48 journaux « manqués » tirés au hasard (graines 7, 21, 99, 1234).

### Effet

Tout utilisateur qui ouvre « Manqués » reçoit une erreur. Les trois clients envoient filter=missed : apps/web/src/lib/api/calls.ts:199, CallHistoryService.swift:7, CallHistoryRepository.kt:210.

### Correctif

Correctif écrit et essayé hors dépôt : <banc>/appels/journal.patch (`git apply --check` réussit sur 11689df46). Il ne touche que callHistoryList.ts et corrige aussi le constat de performance du journal.

Règle : aucun where du journal ne traverse une relation.

1. Ajouter `readerCalls(prisma, userId, windowStart)` :
```ts
const [seatIds, memberships, invited] = await Promise.all([
  accountParticipantIds(prisma, userId),
  prisma.participant.findMany({ where: { userId, isActive: true }, select: { conversationId: true } }),
  prisma.callSession.findMany({ where: { invitedUserIds: { has: userId }, startedAt: { gte: windowStart } }, select: { id: true } }),
]);
const lines = seatIds.length === 0 ? [] : await prisma.callParticipant.findMany({
  where: { participantId: { in: seatIds } }, select: { callSessionId: true, role: true, answeredAt: true } });
```
2. journalAccess. Avant : `OR: [{ conversation: { participants: { some: … } } }, { participants: { some: … } }, { invitedUserIds: { has } }]`. Après : `OR: [{ conversationId: { in: reader.conversationIds } }, { id: { in: [lignes du lecteur + invitations] } }]`.
3. missedByReader devient asynchrone : `initiatorId: { not: userId }, OR: [{ status: missed }, { answeredAt: { not: null }, id: { notIn: joined } }, { answeredAt: { not: null }, id: { in: groupesSuivisNonDécrochés } }]`. Les groupes viennent de `callsTrackingAnswers`, puis de `!isDuoCall(shape)`.
4. La direction de l'appel réutilise `reader.lines` : supprimer la requête `participant: { userId }` de la ligne 299.
5. hideCallFromHistory lit l'appel par id, puis vérifie invitation, adhésion active ou ligne de participation (`mayReadCall`).
6. Adapter les doubles des suites callHistory* et CallService.listHistory : ils codent les anciens filtres de relation ou n'ont pas `callParticipant`.

### Pourquoi cette solution

Le code TypeScript corrigé a été comparé à une vérité calculée en JavaScript depuis les documents bruts : 96 journaux sur 96 identiques (all et missed, 4 bases aléatoires de 700 appels avec invités, clés absentes, appels masqués et participations inactives). Le prototype équivalent donne 144 sur 144.

Alternative écartée : ne remplacer que la clause `conversation.type`. La requête ne lèverait plus, mais elle garderait la collision sur `participants` et le coût du constat de performance.

### Témoin à écrire

Un témoin sur un double JavaScript ne peut pas rougir : la panne vient de la traduction de Prisma. Deux témoins :
(1) Test de source dans src/services/calls/__tests__/ : capturer tous les where passés à callSession.findMany par listCallHistory (all et missed) et par clearCallHistory, et échouer si une clé `conversation`, `participants` ou `participant` y apparaît. Rouge aujourd'hui.
(2) Test d'intégration sur un vrai MongoDB en replica set (sauté hors CI, en échec sous CI, comme helpers/redis-server-suite.ts) : créer un appel manqué, appeler listCallHistory avec filter missed, attendre une ligne. Rouge aujourd'hui avec P2010.

### Risque et compatibilité

Aucun changement de contrat HTTP. Avant adaptation des doubles, six des sept suites rejouées rougissent (34 témoins) et callHistoryErase ne démarre plus. Les échecs lus viennent de doubles sans `callParticipant` ou bâtis sur les anciens filtres ; je n'ai pas lu chacun d'eux. Les listes `in` sont bornées par les conversations et les appels du lecteur.

---

## appels-2 · Un raccroché acquitté « succès » laisse l'appel vivant quand une jointure ou un décroché a écrit au même moment

**Gravité** : critique · **Effort** : S · **État au 2026-12-25** : corrigé (ad5e771fb2a) · **Issue** : #26465

**Où** : `src/services/CallService.ts:2425`, `src/services/CallService.ts:1995`, `src/services/calls/endCallRetry.ts:52`, `src/socketio/CallEventsHandler.ts:3402`

**Vérifié dans le code** : services/gateway/src/services/calls/endCallRetry.ts:80-81 rend « stale » si l'appel relu est encore ouvert, et CallService.ts:2308-2310 (endCall), 1676 et 1877 (leaveCall) redécident depuis l'appel relu au lieu d'annoncer un succès.

### Preuve

commitCallEnd rend `lost` sur tout conflit de version : `if (result === 'version-conflict' || isTerminal(current)) return { kind: 'lost', current }`. endCall et leaveCall lèvent alors CallAlreadyEndedError sans regarder `outcome.current.status`, et le gestionnaire de call:end répond `ack({ success: true })` puis s'arrête.

Or `version` est aussi incrémentée par joinCallAttempt et updateCallStatus, qui ne terminent rien. Le commentaire du module (« un conflit de version est bien la trace d'un autre rédacteur ») confond rédacteur et fin d'appel.

Mesure sur un vrai MongoDB, raccroché et jointure lancés avec un décalage aléatoire :
- ±0 ms : 50 raccrochés perdus sur 60
- ±10 ms : 46 sur 60
- ±25 ms : 21 sur 60

État laissé en base : statut ringing ou active, endedAt nul, deux lignes vivantes, activeCallId toujours tenu ; un rappel immédiat répond CALL_ALREADY_ACTIVE.

### Effet

L'appelant raccroche pendant que l'appareil de l'appelé rejoint la salle, ce que les clients font dès la sonnerie. L'application affiche « terminé », mais le serveur garde l'appel. Les autres appareils sonnent jusqu'au délai de 45 s. Si l'appel était actif, la conversation refuse tout nouvel appel jusqu'au ramasse-miettes (120 s sans battement, plus au plus une minute).

### Correctif

Dans appels.patch (<banc>/appels/appels.patch).

1. Dans CallService.ts : `const MAX_STALE_READS = 3;`, un champ `staleReads?: number` dans LeaveCallData et dans les options de endCall.
2. Dans endCall, juste AVANT `if (outcome.kind === 'lost')` :
```ts
if (outcome.kind === 'lost' && !TERMINAL_STATUSES.includes(outcome.current.status)) {
  const staleReads = (options?.staleReads ?? 0) + 1;
  if (staleReads > MAX_STALE_READS) throw new Error(`Call end kept losing to non-terminal writes: ${callId}`);
  return this.endCall(callId, endedBy, participantId, isAnonymous, reason, { ...options, session: outcome.current, staleReads });
}
```
3. Même bloc dans leaveCall : `return this.leaveCall({ ...data, snapshot: undefined, staleReads });`.
4. Corriger la dernière phrase du commentaire d'endCallRetry.ts.

Ne pas toucher à commitCallEnd : rejouer la même écriture utiliserait une durée, un statut et un answeredAt calculés sur l'ancienne lecture.

### Pourquoi cette solution

Avec le code corrigé, même banc : 0 raccroché perdu sur 60 aux trois décalages. Aucun coût sans conflit ; une relecture et une transaction de plus par conflit, trois au plus.

Alternative écartée : retirer `version` du where et ne garder que `status in ACTIVE`. La fin passerait, mais avec un calcul périmé : un appel décroché à l'instant serait rangé « manqué ».

### Témoin à écrire

Étendre src/__tests__/unit/services/CallService.endCallWriteConflict.test.ts : passer dans `options.session` une session dont `version` vaut un de moins que celle du double fakePrisma, encore active. Attendre que la promesse se résolve, que state.session.status soit terminal et que toutes les lignes aient leftAt. Rouge aujourd'hui : CallAlreadyEndedError et session active. Même témoin dans CallService.leaveCallWriteConflict.test.ts.

### Risque et compatibilité

Faible. Une fin déjà terminale lève toujours CallAlreadyEndedError. Avec le correctif, les suites endCallWriteConflict (3), leaveCallWriteConflict (3), callService-leaveCall (14), terminalPairInvariant (6) et leavePreAnswerPickup (7) sont vertes.

---

## appels-3 · Ouvrir le journal d'appels parcourt tous les appels terminés de la plate-forme, deux fois

**Gravité** : critique · **Effort** : M · **État au 2026-12-25** : corrigé (a1d9d865d21) · **Issue** : #26465

**Où** : `src/services/calls/callHistoryList.ts:43`, `src/services/calls/callHistoryList.ts:105`, `src/services/calls/callHistoryList.ts:299`

**Vérifié dans le code** : Les appels du lecteur sont résolus en identifiants par index, sans filtre de relation (1bbfc207626). Ses invitations se cherchent par un index neuf : 49 999 documents lus avant, 40 après. Une personne sans appel : 337,6 ms avant, 17,7 ms après.

**Ce qui reste** : Jouer la migration 2026-12-26-call-invitation-index.mongodb.js, staging d'abord.

### Preuve

Prisma sur MongoDB rend un filtre de relation par un `$lookup` sur l'ensemble avant de filtrer ; le dépôt le dit déjà dans liveCallParticipations.ts (#10831). journalScope et la requête principale portent chacun ces filtres.

Mesure, un lecteur membre de 10 conversations sur 1 000, page de 20, plan IXSCAN { status: 1 } :
- 1 000 appels : médiane 835 ms, 8 000 documents examinés par requête
- 5 000 appels : 3 351 ms, 40 000 par requête
- 20 000 appels : 16 119 ms, 160 000 par requête

La croissance est linéaire avec le trafic de TOUTE la plate-forme. La machine était partagée : les millisecondes sont indicatives, le nombre de documents examinés ne l'est pas.

### Effet

Avec les 1 214 appels cités pour la production dans #22268, l'écran prend déjà de l'ordre de la seconde côté base, et il ralentit pour tout le monde à chaque appel passé par n'importe qui. « Tout effacer » utilise la même portée.

### Correctif

Le même correctif que l'onglet « Manqués » (journal.patch) : la portée est résolue en identifiants, puis MongoDB lit par _id et par conversationId. Les index utilisés existent déjà dans schema.prisma : CallParticipant[participantId], CallParticipant[callSessionId], Participant[userId], Participant[userId, isActive], CallSession[conversationId].

En option, plus tard : `@@index([invitedUserIds])` sur CallSession. Il touche schema.prisma, modifié par la PR #26450, et n'est pas nécessaire aujourd'hui (8 ms pour 5 000 appels, 71 ms pour 20 000).

### Pourquoi cette solution

Fonction complète corrigée, même base : 1 000 appels, 835 ms vers 41 ms ; 5 000 appels, 3 351 ms vers 50 ms. Documents examinés par les requêtes principales : 40 000 vers 50. Prototype à 20 000 appels : 16 119 ms vers 122 ms.

Alternative écartée : ajouter un index. Aucun index ne sert un filtre appliqué après un `$lookup`.

### Témoin à écrire

Le témoin de source du constat précédent (aucune clé de relation dans un where du journal) couvre celui-ci. Le compléter par un inventaire des where de src/services/calls et src/socketio/call-*.ts qui refuse `participant: { userId` ; il désignera aussi callCaptureJournal.ts:140, à convertir de la même façon.

### Risque et compatibilité

Voir le constat sur « Manqués » : un seul lot corrige les deux.

---

## appels-4 · Redis coupé, la signalisation des appels se fige alors que les deux correspondants sont sur le même processus

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (f41d0eba93c) · **Issue** : #26465

**Où** : `src/socketio/CallEventsHandler.ts:1440`, `src/socketio/CallEventsHandler.ts:1344`, `src/socketio/CallEventsHandler.ts:2438`, `src/socketio/CallEventsHandler.ts:2504`, `src/socketio/CallEventsHandler.ts:2750`, `src/socketio/CallEventsHandler.ts:3381`, `src/socketio/redis-adapter.ts:87`

**Vérifié dans le code** : services/gateway/src/socketio/call-room-sockets.ts:36-77 : lecture locale pour les signaux, lecture de grappe bornée à 1 s avec repli local, vidage de salle sans lecture ; CallEventsHandler.ts:2942 et 3353, call-ring.ts et CallCleanupService.ts:496 l'emploient.

### Preuve

resolveTargetSockets fait `io.in(room).fetchSockets()`, qui attend un PUBSUB NUMSUB Redis, puis filtre par getUserId, une carte LOCALE au processus : toute socket d'un autre nœud est de toute façon écartée. Le client Redis est posé avec maxRetriesPerRequest: null, donc une commande attend sans fin quand Redis est coupé.

Banc réel (deux clients socket.io, vrai redis-server tué en cours d'appel) :
- Redis vivant : candidat ICE relayé en 64 ms
- Redis coupé : RIEN après 8 000 ms
- Redis coupé : aucun accusé de call:end après 8 001 ms

Coût normal d'une lecture : 74,9 µs contre 5,1 µs en local.

Le dépôt a déjà traité ce défaut ailleurs (boundedRoomRead.ts, #23599, #21081) et utilise déjà `io.local` (AdminMetricsHandler.ts:139). Aucun fichier d'appel ne le fait. La lecture de la ligne 2438 ne sert qu'à un message de journal.

### Effet

Un redémarrage ou une coupure de Redis empêche tout nouvel appel de s'établir et tout raccroché d'être acquitté, sur l'unique conteneur de production.

### Correctif

Dans appels.patch :
1. resolveTargetSockets :
```ts
const socketsInRoom = await io.local.in(ROOMS.call(callId)).fetchSockets();
return socketsInRoom.filter((s) => getUserId(s.id) === targetUserId).map((s) => s.id);
```
2. evictCallRoomSockets devient synchrone : `io.in(ROOMS.call(callId)).socketsLeave(ROOMS.call(callId));`. Remplacer par cet appel les copies « fetchSockets + Promise.all(leave) » des lignes 2504, 2750 et 3381.
3. Supprimer la lecture de journalisation de call:leave (2438) et les champs socketsInRoom et socketIds.
4. Doubles de test : ajouter `local: { in: () => ({ fetchSockets }) }` et `socketsLeave: jest.fn()`.

Reste à faire dans un second pas, non couvert par le patch : lignes 663, 680, 989, 2209, 3919, call-ring.ts:124, call-room-eviction.ts:37, call-group-decline.ts:33, call-live-frame-events.ts:46, call-removal-notice.ts:24, CallCleanupService.ts:542. Utiliser readRoomSockets avec une échéance d'une seconde, puis io.local en repli.

### Pourquoi cette solution

Même banc avec le code corrigé, Redis coupé : ICE relayé en 7 ms, call:end acquitté en 52 ms.

La lecture locale rend le même résultat que la lecture de grappe, puisque le filtre qui suit est local. socketsLeave retire aussi les sockets des autres nœuds, sans attendre de réponse. Alternative écartée pour ce site : une échéance seule laisserait une seconde d'attente par candidat ICE.

### Témoin à écrire

Dans une suite CallEventsHandler, double où `io.in().fetchSockets()` rend une promesse jamais résolue et où `io.local.in().fetchSockets()` rend la socket cible : émettre call:signal et attendre la remise ; émettre call:end et attendre l'accusé. Rouge aujourd'hui, les deux restent en attente. Témoin de bout en bout possible avec redis-server-suite.ts.

### Risque et compatibilité

49 suites d'appel ont un double fetchSockets. Avec l'ensemble d'appels.patch, 13 rougissent (61 témoins). Une fois `local` et `socketsLeave` simulés, il reste 7 témoins rouges, tous sur la reprise d'erreur traitée au constat suivant. call:join et la sonnerie restent exposés à une coupure de Redis tant que le second pas n'est pas fait.

---

## appels-5 · Une erreur passagère pendant le départ d'UNE personne termine l'appel de tout le monde, même si l'émetteur n'en fait pas partie

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (b6778b220ca) · **Issue** : #26465

**Où** : `src/socketio/CallEventsHandler.ts:2541`, `src/socketio/CallEventsHandler.ts:2771`, `src/socketio/CallEventsHandler.ts:3433`, `src/socketio/CallEventsHandler.ts:1277`

**Vérifié dans le code** : services/gateway/src/socketio/call-departure-recovery.ts:35-45 : en groupe seule la personne sort, sans ligne vivante rien ne change ; les trois reprises passent par là (CallEventsHandler.ts:2514, 2743, 3403).

### Preuve

Les catch de call:leave, call:force-leave et call:end appellent forceEndOrphanedCallAfterOptimisticBroadcast, puis forceEndOrphanedCallSession, qui pose leftAt sur TOUTES les lignes et termine la session, sans regarder si l'appel est un groupe ni qui a émis.

Reproduit avec de vrais clients :
- Groupe de trois, un départ, une seule lecture de salle qui échoue : statut « ended completed », 0 ligne vivante, et les deux personnes restantes reçoivent call:ended.
- Une personne ÉTRANGÈRE à la conversation émet call:leave avec l'identifiant de l'appel. Sans panne, rien ne se passe. Si la lecture de session échoue une fois, l'appel des deux autres est terminé et elles reçoivent call:ended.

call:end porte une garde pour les refus d'autorisation depuis le 2026-07-10 ; call:leave n'en a aucune, et son try commence avant tout contrôle d'appartenance. La fonction voisine forceCleanupParticipationAfterLeaveFailure ne ferme que la participation du partant.

### Effet

Une erreur MongoDB ou Redis d'un instant pendant qu'un participant quitte coupe la conversation de tous les autres. La panne ne se provoque pas à volonté dans ce que j'ai lu ; l'effet sur l'appel d'autrui, lui, est établi.

### Correctif

Dans appels.patch, une fonction `recoverFailedDeparture(io, { callId, userId, error, reason?, allowPreJoinDecline? })` :
```ts
const session = await this.callService.getCallSession(callId);
const line = session.participants.find((p) => (p.participant?.userId ?? p.participantId) === userId && !p.leftAt);
if (isDuoCall({ conversation: session.conversation ?? null, invitedUserIds: session.invitedUserIds ?? null })) {
  const mayEnd = line || (input.allowPreJoinDecline && (await this.resolvePreJoinDeclineParticipantId(userId, callId)));
  if (mayEnd) await this.forceEndOrphanedCallAfterOptimisticBroadcast(io, callId, userId, input.reason);
  return;
}
if (!line) return;
await this.forceCleanupParticipationAfterLeaveFailure({ io, participation: { id: line.id, participantId: line.participantId, callSessionId: callId, callSession: session }, userId, leaveError: input.error });
```
Les trois catch l'appellent avec `userId: recoverUserId()` ; seul call:end passe `allowPreJoinDecline: true`. Le tout est dans un try/catch qui journalise : si la relecture échoue aussi, le ramasse-miettes tranche.

Dans le patch, la méthode est insérée entre le commentaire de forceEndOrphanedCallAfterOptimisticBroadcast et cette fonction : la remonter au-dessus du commentaire.

### Pourquoi cette solution

Mêmes scénarios avec le correctif : le groupe reste actif avec 2 lignes vivantes et reçoit participant-left ; l'étrangère ne change rien. Le duo garde la fin forcée. Aucune requête de plus hors erreur.

Alternative écartée : supprimer la reprise et attendre le ramasse-miettes. Un duo resterait bloqué environ deux minutes, le défaut que cette reprise corrigeait.

### Témoin à écrire

Dans une suite CallEventsHandler : (1) groupe de trois, leaveCall rejette une fois ; attendre que forceEndOrphanedCallSession ne soit pas appelé et que participant-left parte. (2) Émetteur sans ligne, getCallSession rejette puis répond ; attendre aucune écriture ni call:ended. Rouges aujourd'hui, la fin forcée est appelée dans les deux cas.

Ajouter `conversation: { type: 'direct' }` aux sessions des 7 témoins existants de reprise (CallEventsHandler.test.ts : 4, -end : 2, -signal-cache-invalidation : 1), qui ne précisent pas la forme de l'appel.

### Risque et compatibilité

Faible. Dans le cas d'un groupe, la reprise passe par une fonction déjà utilisée à la déconnexion.

---

## appels-6 · L'accusé de call:end attend l'envoi des notifications push

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (0551fcc8fde) · **Issue** : #26465

**Où** : `src/socketio/CallEventsHandler.ts:456`, `src/socketio/CallEventsHandler.ts:3355`, `src/socketio/call-missed-notifications.ts:207`

**Vérifié dans le code** : services/gateway/src/socketio/CallEventsHandler.ts:461-462 : l'envoi des push est détaché avec un catch, l'accusé de call:end ne l'attend plus.

### Preuve

broadcastCallEnded fait `await this.sendCallCancellationPushes(...)`, qui attend `Promise.all(pushService.sendToUser)`, donc APNs et FCM. call:end attend broadcastCallEnded avant `ack({ success: true })`.

Mesure avec un service de push ralenti, appel jamais décroché :
- push 0 ms : accusé en 40 ms
- push 1 000 ms : 1 039 ms
- push 4 000 ms : 4 037 ms

Le commentaire du même gestionnaire dit que le client abandonne après 3 s et renvoie alors un second call:end ; postCallSummary a déjà été détaché pour cette raison, pas les push. PushNotificationService autorise 10 s par envoi.

### Effet

APNs ou FCM lent pendant qu'on annule un appel qui sonne : le client croit que le raccroché a échoué, renvoie call:end et relance une réconciliation.

### Correctif

Dans broadcastCallEnded :
```ts
// avant
await this.sendCallCancellationPushes(callId, conversationId, endedEvent);
// après
void this.sendCallCancellationPushes(callId, conversationId, endedEvent)
  .catch((error: unknown) => logger.error('call_cancel fan-out rejected', { callId, error }));
```
Le `.catch` est nécessaire : sendNeverJoinedCancellationPushes absorbe ses erreurs, mais un rejet non géré arrêterait le processus. Inclus dans appels.patch.

### Pourquoi cette solution

Avec le correctif : 77, 37 et 53 ms pour des push de 0, 1 000 et 4 000 ms. L'accusé ne dépend plus du fournisseur. L'événement call:ended part toujours avant les push, l'ordre utile ne change pas.

Alternative écartée : une échéance sur les push ajouterait encore cette durée à l'accusé.

### Témoin à écrire

Suite CallEventsHandler-end : pushService.sendToUser rend une promesse jamais résolue ; émettre call:end sur un appel en sonnerie et attendre `ack({ success: true })`. Rouge aujourd'hui, l'accusé n'arrive pas. Garder un témoin que la push part bien.

### Risque et compatibilité

Un test qui lit la push juste après le gestionnaire doit laisser passer une microtâche. Les suites rejouées n'ont montré aucun rouge dû à ce point.

---

## appels-7 · Le décroché peut être perdu en groupe quand un troisième appareil rejoint au même instant

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (ad5e771fb2a) · **Issue** : #26465

**Où** : `src/services/CallService.ts:1025`, `src/socketio/CallEventsHandler.ts:3108`, `src/socketio/CallEventsHandler.ts:499`

**Vérifié dans le code** : services/gateway/src/services/CallService.ts:923-925 : un décroché devancé par une autre écriture se rejoue sur l'appel relu, trois fois au plus, et jamais sur un appel terminé (ligne 865).

### Preuve

updateCallStatus écrit sous `version: call.version`. Si `lock.count === 0`, il journalise « no-op » et rend la session sans relire si la course perdue était une fin ou une simple jointure.

Mesure sur un vrai MongoDB, un décroché et une troisième jointure ensemble : answeredAt reste nul et le statut reste ringing dans 3 cas sur 60 (±0 ms), 4 sur 60 (±10 ms), 5 sur 60 (±25 ms). Une seconde série à ±10 ms donne encore 4 sur 60, et une seconde série à ±0 ms donne 0 sur 60 : la fréquence dépend de la charge.

Ensuite, par lecture du code : en groupe, le minuteur de sonnerie reste armé après le premier décroché. À 45 s, il trouve encore ringing et range l'appel « manqué ».

### Effet

Un groupe qui se parle est coupé à 45 s et noté « manqué », sauf si une autre réponse SDP passe entre-temps.

### Correctif

Dans appels.patch : ajouter un quatrième paramètre `staleReads = 0` à updateCallStatus, puis
```ts
if (lock.count === 0) {
  const current = await this.getCallSession(callId);
  const pickupLost = newStatus === CallStatus.active && !current.answeredAt && !TERMINAL_STATUSES.includes(current.status);
  if (pickupLost && staleReads < MAX_STALE_READS) return this.updateCallStatus(callId, newStatus, endReason, staleReads + 1);
  logger.warn('⚠️ Call status update lost race to a concurrent write — no-op', { callId, requestedStatus: newStatus });
  return current;
}
```
La reprise est limitée au décroché : rejouer un `reconnecting` périmé par-dessus un `active` récent serait faux.

### Pourquoi cette solution

À ±10 ms : 4 perdus sur 60 avant, 0 sur 60 après. Un appel déjà fini n'est jamais ranimé, le test terminal le protège, et le cas sans conflit ne coûte rien.

Alternative écartée : écrire answeredAt sans verrou de version pourrait ranimer une session terminée, défaut décrit dans le commentaire existant.

### Témoin à écrire

Test unitaire de CallService : updateMany rend 0 puis 1, et la relecture rend une session ringing sans answeredAt. Attendre deux écritures et une session active avec answeredAt. Rouge aujourd'hui, une seule écriture. Second témoin : la relecture rend `ended`, aucune seconde écriture.

### Risque et compatibilité

Très faible ; CallService.test.ts reste vert sur ce point.

---

## appels-8 · La fin forcée prend un conflit d'écriture passager pour « quelqu'un d'autre a terminé » et laisse l'appel actif

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (ad5e771fb2a) · **Issue** : #26465

**Où** : `src/services/CallService.ts:789`

**Vérifié dans le code** : services/gateway/src/services/calls/forceEndOrphanedSession.ts:88-103 : après un conflit passager, l'appel est relu et l'écriture retentée ; null n'est rendu que si l'appel est déjà terminé.

### Preuve

forceEndOrphanedCallSession fait `if (this.isTransientWriteConflict(error)) return false`, avec un commentaire qui affirme qu'un P2034 signifie qu'un autre rédacteur terminal a gagné. endCallRetry.ts établit le contraire (#8293) : une simple écriture de télémétrie sur la ligne du participant suffit.

Mesure sur un vrai MongoDB, fin forcée pendant des écritures lastHeartbeatAt concurrentes, charge volontairement dense : 38 fins perdues sur 40. La fonction rend null et le statut reste active.

Cette fonction est justement appelée quand la fin normale vient d'échouer, donc souvent dans un moment de conflit.

### Effet

La dernière reprise échoue en silence : pas de call:ended, conversation toujours réservée, appel en cours jusqu'au ramasse-miettes.

### Correctif

Dans appels.patch : remplacer la transaction et son `.catch` par `commitCallEnd`, déjà utilisé par endCall et leaveCall.
- write : même transaction, `return 'version-conflict'` si `updated.count === 0`, sinon `'written'`
- readCurrent : `() => this.getCallSession(callId)`
- isTerminal : `(current) => TERMINAL_STATUSES.includes(current.status)`
- isTransientConflict : `(error) => this.isTransientWriteConflict(error)`

Puis `if (outcome.kind === 'lost') return null;`. Après trois essais, l'erreur remonte ; les deux appelants la journalisent déjà.

### Pourquoi cette solution

Même charge avec le correctif : 0 fin perdue sur 40. Une seule règle pour les trois écrivains au lieu de deux qui se contredisent, et 15 lignes de commentaire faux en moins.

### Témoin à écrire

Le témoin « returns null instead of throwing… P2034 (Vague 19) » de CallService.test.ts:6121 grave l'ancienne règle : le remplacer. Un P2034 suivi d'une relecture encore active doit donner une seconde transaction et un résultat non nul ; un P2034 suivi d'une relecture terminale doit donner null. Le premier est rouge aujourd'hui.

### Risque et compatibilité

Faible : dans CallService.test.ts, 229 témoins sur 230 restent verts, le dernier est celui à remplacer.

---

## appels-9 · Dans un appel de groupe, la personne qui a refusé reçoit quand même « appel manqué »

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (d23d79bf8a5) · **Issue** : #26465

**Où** : `src/services/calls/unrespondedParticipants.ts:4`, `src/socketio/CallEventsHandler.ts:3291`, `src/socketio/CallEventsHandler.ts:3329`, `src/socketio/call-missed-notifications.ts:41`

**Vérifié dans le code** : services/gateway/src/services/CallService.ts:2539 retire des « appels manqués » les refus de groupe retenus aux lignes 2155 et 2182 (services/calls/groupDeclines.ts).

### Preuve

unrespondedParticipantUserIds retient tout membre sans ligne décrochée. Un refus de groupe n'écrit rien qui le distingue d'une absence de réponse.

Reproduit avec quatre clients réels : le membre 1 décroche, le 2 refuse sans avoir rejoint, le 3 sonne puis refuse. L'envoi des « appels manqués », déclenché comme à l'échéance de sonnerie, vise les membres 2 et 3, soit exactement ceux qui ont refusé.

En duo, le code traite déjà ce cas comme un défaut (commentaire de endCall : « une notification appel manqué pour un appel que le callee venait de REFUSER »).

### Effet

Notification et pastille « appel manqué » 45 s après avoir touché « Refuser ».

### Correctif

Dans appels.patch :
1. CallEventsHandler : `groupDecliners: Map<string, { at: number; userIds: Set<string> }>` et `noteGroupDecline(callId, userId)`.
2. L'appeler dans la branche preJoinDecline non terminale (3291) et quand leaveIsRefusal est vrai (3329).
3. Le balayage existant de 60 s supprime les entrées de plus de 10 minutes : la carte reste bornée.
4. sendMissedCallNotifications reçoit un troisième paramètre `decliners: ReadonlySet<string> = new Set()` et retire ces comptes.

### Pourquoi cette solution

Même scénario avec le correctif : aucune notification envoyée. Aucune requête de plus.

Alternatives écartées : une colonne « refusé » toucherait schema.prisma, modifié par la PR #26450, pour une information utile 45 s. Écrire dans metadata entrerait en course avec endCall, qui réécrit cet objet entier. Seule perte : un redémarrage dans ces 45 s, où l'on retombe sur le comportement actuel.

### Témoin à écrire

Étendre CallEventsHandler-group-decline-25563.test.ts : un membre refuse, un autre ne répond pas, puis appeler createMissedCallNotifications. Attendre une seule notification, pour celui qui n'a pas répondu. Rouge aujourd'hui, les deux sont prévenus.

### Risque et compatibilité

Très faible ; le paramètre ajouté est optionnel.

---

## appels-10 · Chaque battement et chaque relevé de qualité relit toute la session d'appel pour vérifier un droit

**Gravité** : mineur · **Effort** : M · **État au 2026-12-25** : corrigé (83074ab8c7e) · **Issue** : #26465

**Où** : `src/socketio/call-participants.ts:302`, `src/socketio/CallEventsHandler.ts:3443`, `src/socketio/CallEventsHandler.ts:3480`

**Vérifié dans le code** : services/gateway/src/socketio/call-participants.ts:91-108 : callRoster lit seulement les lignes de l'appel, et sert le battement (CallEventsHandler.ts:3437) comme le relevé de qualité (ligne 3470).

**Ce qui reste** : Hors du constat principal : call:signal relit encore toute la session quand son cache de 2 s est froid (CallEventsHandler.ts:305).

### Preuve

Requêtes MongoDB comptées de bout en bout avec de vrais clients :
- call:heartbeat, toutes les 10 s : 6 requêtes
- call:quality-report, toutes les 5 s : 11 requêtes
- call:signal quand le cache de 2 s est froid : 6 requêtes

L'autorisation passe par getCallSession, qui charge tous les participants, leurs comptes et la conversation : 6 requêtes, 8,09 ms de médiane, 6 796 octets de JSON pour cinq personnes.

Un participant coûte donc 6 × 6 + 12 × 11 = 168 requêtes par minute ; un appel à cinq, 840.

### Effet

Charge de fond proportionnelle aux appels en cours, pour une réponse oui ou non. Pas de panne aujourd'hui, mais c'est le premier coût qui grandit avec les appels simultanés.

### Correctif

1. Dans call-participants.ts, ajouter `callRoster(prisma, callId)` :
```ts
prisma.callParticipant.findMany({
  where: { callSessionId: callId },
  select: { participantId: true, leftAt: true, participant: { select: { userId: true } } },
})
```
2. L'utiliser dans resolveActiveCallParticipant, resolveActiveCallParticipantId, resolveQualityReporter et resolveEverCallParticipantId, avec les mêmes filtres en mémoire. resolveActiveCallSpeaker a besoin du nom : ajouter `user: { select: { displayName: true, username: true } }` à son propre select.
3. NE PAS écrire `where: { callSessionId, participant: { userId } }` : c'est une seule requête, mais mesurée à 65 ms, car Prisma parcourt toute la collection.

### Pourquoi cette solution

Mesuré sur la même base : 2 requêtes, 3,01 ms, 556 octets, contre 6 requêtes, 8,09 ms, 6 796 octets. Par participant et par minute : 168 vers 96 requêtes (calcul : 6 × 2 + 12 × 7).

Alternative écartée : mettre le droit en cache. Un participant exclu garderait ses droits jusqu'à l'expiration.

### Témoin à écrire

Compter les appels Prisma dans un test unitaire de call-participants : attendre callParticipant.findMany une fois et aucun callSession.findUnique. Rouge aujourd'hui. Ajouter un témoin par sens : actif accepté, parti refusé, parti depuis moins de 30 s accepté pour la qualité, étranger refusé.

### Risque et compatibilité

Les doubles qui simulent getCallSession pour l'autorisation sont à adapter. Ce correctif n'a pas été écrit ni essayé, seules les lectures ont été mesurées.

---

## appels-11 · Un appel dont une ligne n'a jamais battu ne se ferme jamais, même après le plafond de deux heures

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (b4b65be0a5b) · **Issue** : #26465

**Où** : `src/services/CallCleanupService.ts:290`, `src/services/CallCleanupService.ts:379`, `src/services/CallService.ts:905`

**Vérifié dans le code** : services/gateway/src/services/CallCleanupService.ts:323-340 : la vivacité se juge ligne par ligne, avec la même règle pour les paliers 2 (ligne 251) et 4 (ligne 285) ; une ligne qui n'a jamais battu ne protège plus l'appel.

### Preuve

Dès qu'un participant a battu en mémoire, le ramasse-miettes compare `staleParticipants.length >= call.participants.length`. Une ligne vivante qui n'a jamais battu n'est jamais dans la liste des silencieux, donc la condition ne peut pas être vraie. hasFreshLiveness (`stale.length < participants.length`) fait la même erreur et ÉPARGNE l'appel au plafond de deux heures. Le commentaire de CallService.ts:1440 croit que ce plafond le rattrape.

Reproduit : appel actif, A muet depuis 4 h, B sans aucun battement. runCleanup ferme 0 appel ; un tiers qui rappelle reçoit CALL_ALREADY_ACTIVE. Témoin : en donnant un battement ancien à B, le même appel est fermé.

Trois règles de vivacité différentes coexistent : palier 2, palier 4 et isPhantomCallStale.

### Effet

Conversation où l'on ne peut plus lancer d'appel jusqu'au redémarrage de la passerelle. L'état est rare : il faut une jointure sans battement (par REST, ou un appareil non revenu après un redémarrage) et un second participant qui reste connecté mais ne bat plus. Je n'ai pas d'occurrence mesurée en production.

### Correctif

Correctif écrit : <banc>/appels/ramasse-miettes.patch, à appliquer APRÈS appels.patch.
1. CallService : `hasBeaten(callId, participantId)` rend `this.heartbeats.get(callId)?.has(participantId) ?? false`.
2. hasFreshLiveness juge ligne par ligne : si la ligne a battu en mémoire, `!silentInMemory.has(participantId)` ; sinon `max(lastHeartbeatAt ?? joinedAt, bootedAt) >= seuil`.
3. Le palier 4 remplace ses deux branches par `if (call.participants.length === 0 || this.hasFreshLiveness(call, now)) continue;` puis forceEndCall.

### Pourquoi cette solution

Avec le correctif, le même appel est fermé et le tiers peut rappeler. CallCleanupService.ts passe de 554 à 503 lignes, avec une règle au lieu de deux. La tolérance de 300 s des appareils en arrière-plan est gardée, puisque getStaleHeartbeats reste la source.

Alternative écartée : ignorer toute ligne sans battement fermerait l'appel d'une personne qui vient de rejoindre.

### Témoin à écrire

CallCleanupService.test.ts : deux lignes vivantes, une silencieuse en mémoire depuis plus de 120 s, l'autre sans battement et rejointe il y a 4 h, démarrage ancien ; attendre cleaned = 1. Rouge aujourd'hui, 0. Témoin inverse : la seconde ligne rejointe il y a 5 s, attendre 0.

### Risque et compatibilité

14 témoins rougissent tant que leur double n'a pas `hasBeaten`. Avec cette méthode simulée, il en reste 5. Les deux que j'ai lus : l'un a une ligne sans participantId, l'autre interdit d'appeler getStaleHeartbeats.

---

## appels-12 · setupCallEvents fait 2 279 lignes et la fin d'un appel est réécrite dans une dizaine d'endroits, ce qui a produit plusieurs des défauts ci-dessus

**Gravité** : majeur · **Effort** : L · **État au 2026-12-25** : en partie corrigé (1aaa46e61d2) · **Issue** : #26465

**Où** : `src/socketio/CallEventsHandler.ts:1668`, `src/socketio/CallEventsHandler.ts:478`, `src/services/CallService.ts:731`, `src/services/CallService.ts:1215`, `src/services/CallService.ts:1275`, `src/services/CallService.ts:1649`, `src/services/CallService.ts:2185`, `src/services/CallCleanupService.ts:406`

**Vérifié dans le code** : setupCallEvents passe de 2 261 à 93 lignes : dix modules reçoivent les gestionnaires entiers, logique et ordre d'enregistrement inchangés. CallEventsHandler.ts passe de 3 958 à 1 770 lignes. Comparaison ligne à ligne avec l'ancien code : rien de perdu.

**Ce qui reste** : Réunir les écritures de fin d'appel en un seul site, puis découper les gestionnaires encore longs : #26562. La recette demande deux vrais téléphones. CallEventsHandler.ts reste au-dessus de 1 200 lignes.

### Preuve

Une seule méthode, lignes 1668 à 3946, enregistre 16 gestionnaires (call:signal 337 lignes, call:end 305, call:join 296, call:force-leave 244, call:leave 211, call:initiate 191), alors que la règle du dépôt est de 80 lignes par fonction.

La suite « effacer le minuteur, call:ended, résumé, appel manqué, vider la salle » est recopiée dans call:leave, call:force-leave, call:end, la reprise d'erreur, l'expiration de grâce et le ramasse-miettes.

Dix écrivains terminaux coexistent : échéance de sonnerie, forceEndOrphanedCallSession, branche terminale d'updateCallStatus (que son commentaire dit inatteignable), balayage fantôme, balayage zombie, leaveCall idempotent, leaveCall, endCall, markCallAsMissed et CallCleanupService.forceEndCall. Ils divergent :
- P2034 relu par deux d'entre eux et pas par forceEndOrphanedCallSession
- reprise d'erreur écrite différemment dans call:end et dans call:leave
- postCallSummary détaché dans call:end, attendu dans call:leave
- les balayages fantôme et zombie d'initiateCall ignorent `updateMany.count` et annoncent call:ended même si leur écriture n'a rien changé (lu, non reproduit)

### Effet

Chaque correction doit être refaite à la main dans chaque copie. Les commentaires « sibling drift » et « mirrors call:end » du fichier racontent ces oublis successifs.

### Correctif

Découpage en cinq lots, un commit chacun, sans changer le comportement ; le détail est dans le champ redesign. Le patron existe déjà dans le fichier : registerCallClientReportEvents, registerCallRecordingEvents et registerCallControlEvents reçoivent `(deps, socket, { getUserId, rememberAuth })`.

Appliquer d'abord appels.patch : il réduit déjà les vidages de salle à un appel et les reprises à une fonction.

### Pourquoi cette solution

Les défauts prouvés ici viennent de copies qui ont divergé ; un seul écrivain terminal les empêche de revenir. Le découpage par gestionnaire garde les suites actuelles utilisables, car elles passent toutes par setupCallEvents (65 fichiers de test).

Alternative écartée : tout réécrire en une fois. L'équivalence ne serait plus vérifiable étape par étape.

### Témoin à écrire

1. Avant de commencer, un témoin d'inventaire : appeler setupCallEvents sur une socket factice et comparer la liste ordonnée des noms passés à socket.on à une liste gravée. Il doit rester vert à chaque lot.
2. Après chaque lot, rejouer sans les modifier CallEventsHandler.test.ts, les suites CallEventsHandler-*.test.ts, calls-two-socket-e2e, calls-multi-device-ring-e2e et call-end-before-ack-e2e.
3. Pour l'écrivain unique, un cliquet de source qui compte les écritures de `endedAt` sur callSession et ne peut que baisser. Rouge si une copie est ajoutée.

### Risque et compatibilité

Plusieurs tests lisent le texte de CallEventsHandler.ts (ack-exit-sweep, call-controls-wiring, call-entry-living-participation, live-audience-bound-sweep) : ils suivent le code déplacé dans le même commit. Baisser les plafonds de gateway-file-size-budget à chaque lot.
