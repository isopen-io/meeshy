# Temps réel : connexion, présence, file hors ligne

9 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## temps-reel-1 · Une socket qui se ferme pendant l'authentification est inscrite quand même : le compte reste « en ligne » jusqu'au redémarrage et ses messages ne sont plus jamais mis en file

**Gravité** : critique · **Effort** : S · **État au 2026-12-25** : corrigé (f023df813e2) · **Issue** : #26458

**Où** : `src/socketio/handlers/AuthHandler.ts:434-441`, `src/socketio/handlers/AuthHandler.ts:615-629`, `src/socketio/handlers/AuthHandler.ts:691-880`, `src/socketio/offlineParticipantQueue.ts:581-587`

**Vérifié dans le code** : services/gateway/src/socketio/handlers/AuthHandler.ts:436 et :619 : les deux portes (inscrit, invité) sortent par _diedDuringAdmission (:663) si la socket est fermée, juste avant _registerUser (:443, :632), sans attente entre les deux.

### Preuve

LECTURE. `_authenticateJWTUser` enchaîne six attentes (admission de session, user.findUnique, admitPersonalRooms, attachSocketSessionId, joinE2EEDeviceRoom, joinUserConversations) puis appelle `_registerUser` l.441 sans regarder si la socket vit encore. Si elle se ferme entre-temps, `handleDisconnection` est déjà passé : il est sorti tout de suite, puisque `socketToUser` ne connaissait pas la socket. `_registerUser` inscrit ensuite une socket dont aucun `disconnect` ne viendra plus. Même forme sur la porte invitée, l.629.
BANC (passerelle compilée depuis dev, Mongo et Redis réels). 60 connexions JWT coupées 0 à 29 ms après `connect`. Six secondes plus tard : active_connections = 0, connected_users = 60, 60 comptes sur 60 à isOnline = true en base. Second essai : 10 sur 10. Une connexion puis déconnexion propre du même compte ne répare rien (la socket morte reste dans `userSockets`).
PERTE. Après un message dans leur groupe, 0 de ces 10 comptes a une clé `delivery:queue:<id>`, contre 10 sur 10 pour des comptes hors ligne ordinaires : `offlineParticipantQueue` ne met pas en file quand `connectedUsers.has(queueKey)`.
Aucun balayeur ne rattrape : MaintenanceService interroge la même carte.
La garde existe déjà (`utils/socketStillAlive.ts`), posée dans StatusHandler (#24541) et liveLocationCaller (#23885), pas ici.

### Effet

Un téléphone qui perd le réseau, ou passe en arrière-plan, pendant la poignée de main. Ses amis le voient « en ligne » jusqu'au prochain redémarrage de la passerelle. Les événements qu'il manque ensuite ne sont plus rejoués ; seul le rattrapage REST du client les lui rend. Les cartes `connectedUsers`, `socketToUser` et `userSockets` grossissent sans fin.

### Correctif

1. Dans src/socketio/handlers/AuthHandler.ts, importer la garde : `import { socketStillAlive } from '../utils/socketStillAlive';`
2. Ajouter la méthode, juste avant le commentaire de `_registerUser` :
```ts
  /**
   * Une socket fermée pendant les lectures d'admission a déjà vu passer son `disconnect` : l'inscrire
   * laisserait le compte « en ligne » pour la vie du processus et désarmerait sa file hors ligne.
   */
  private _diedDuringAdmission(socket: Socket, key: string): boolean {
    if (socketStillAlive(socket)) return false;
    logger.info('socket closed during admission — not registered', { socketId: socket.id, userId: key });
    return true;
  }
```
3. Porte inscrite. AVANT :
```ts
const failedRooms = await joinUserConversations(this.prisma, socket, user.id, false);
```
APRÈS : la même ligne, suivie de `if (this._diedDuringAdmission(socket, user.id)) return;`
4. Porte invitée. Après `const guestJoinFailed = await joinConversationRoomsWithRetry(socket, [participant.conversationId]);`, ajouter `if (this._diedDuringAdmission(socket, participant.id)) return;`
5. Aucun `await` ne doit s'intercaler entre cette garde et `_registerUser`.
6. Ne pas ajouter de nettoyage de rooms : à la fermeture, Socket.IO 4.8 appelle `leaveAll()` puis pose `this.join = noop`. `leaveAll` est d'ailleurs privé et ne compile pas.
7. Compléter les doubles de socket des 24 fichiers de test qui font `new AuthHandler(` : ajouter `connected: true` à côté de `handshake:`. La commande `sed -i -E 's/^(\s*)handshake: /\1connected: true,\n\1handshake: /'` en règle 22 ; `AuthHandler.contact-return.test.ts` a son double sur une seule ligne et se corrige à la main ; `AuthHandler.foreground-presence.test.ts` passe sans changement.
Patch complet, qui s'applique (`git apply --check` vert) : <banc>/rt/correctifs-coeur-temps-reel.patch

### Pourquoi cette solution

Mesuré sur la copie corrigée : 60 connexions coupées donnent connected_users = 0 et isOnline = 0, contre 60 et 60. Coût : une lecture de booléen. Alternatives écartées. (a) Un balayeur périodique laisse une fenêtre de perte et ajoute un timer. (b) `if (socket.connected === false)` ne casse aucun double de test, mais contredit la doctrine écrite dans socketStillAlive.ts (fermé par défaut, c'est le harnais qu'on complète). (c) Inscrire avant les lectures rouvrirait l'ordre « rooms avant inscription » (#16796, #20817).

### Témoin à écrire

Nouveau fichier src/socketio/handlers/__tests__/AuthHandler.dead-socket.test.ts, fourni dans le patch. `joinUserConversations` est retenu par une promesse ; on passe `socket.connected` à false, on appelle `handleDisconnection`, puis on libère. Il assert `connectedUsers.size === 0`, `socketToUser.size === 0`, `userSockets.size === 0` et aucun appel à `updateUserOnlineStatus`. Rouge aujourd'hui (attendu 0, reçu 1), vert après. Un second cas, socket restée ouverte, prouve que le témoin n'est pas vide.

### Risque et compatibilité

Faible, aucun changement de protocole. Après l'ajout de `connected: true`, les 24 suites AuthHandler sont vertes et `tsc --noEmit` rend 0. Sans cet ajout, 18 suites sur 24 rougissent : c'est attendu, il ne faut pas assouplir la garde pour les faire passer.

---

## temps-reel-2 · La file hors ligne est vidée après l'instantané de présence et sans vérifier que la socket vit : une connexion coupée détruit les événements en attente

**Gravité** : critique · **Effort** : S · **État au 2026-12-25** : corrigé (b8f634584b5) · **Issue** : #26458

**Où** : `src/socketio/MeeshySocketIOManager.ts:1395-1483`, `src/socketio/MeeshySocketIOManager.ts:683-1013`

**Vérifié dans le code** : services/gateway/src/socketio/MeeshySocketIOManager.ts:1032-1038 : sortie si la socket est fermée, puis file et compteurs lancés avant l'instantané ; socketio/offlineReplay.ts (replayOfflineQueue) remet tout en file si l'appareil n'a pas confirmé la réception.

### Preuve

LECTURE. `_emitPresenceSnapshot` attend la construction de l'instantané, puis seulement lance `_drainPendingMessages` (l.1471) et `_emitUnreadCountsSnapshot` (l.1480). Le commentaire voisin affirme pourtant que l'instantané est cosmétique et ne doit rien retenir. `deliveryQueue.drain` (l.686) retire les entrées de Redis, puis les émet vers la room `user:<id>` sans accusé. Si la socket est partie, la room est vide et les entrées sont perdues ; le `catch` se contente d'un warn.
BANC. Compte avec 1 entrée en file, socket coupée 300 ms après `authenticated` : 0 `message:new` reçu, file vide en moins de 810 ms. Socket gardée ouverte : 1 reçu. La fenêtre de perte est la durée de l'instantané : 1,4 s à 500 comptes, 5,5 s à 1 000, 16,7 s à 3 000.

### Effet

Un utilisateur sort du métro : le téléphone se connecte, reperd le réseau deux secondes après, puis revient. Tout ce qui attendait en file (messages, éditions, suppressions, réactions, jusqu'à 500 entrées) a été émis dans le vide. Le rattrapage REST ou delta du client en récupère une partie. Même sans coupure, les messages en attente et les pastilles de non-lus arrivent après l'instantané, donc avec plusieurs secondes de retard.

### Correctif

Dans src/socketio/MeeshySocketIOManager.ts, méthode `_emitPresenceSnapshot` :
1. Importer `socketStillAlive` depuis './utils/socketStillAlive'.
2. Tout en haut de la méthode, avant le `try` :
```ts
    // Vider la file pour une socket déjà fermée la détruirait sans lecteur : elle attend la connexion suivante.
    if (!socketStillAlive(socket)) return;
    // La file et les compteurs D'ABORD : l'instantané est cosmétique et ne retient rien.
    this._drainPendingMessages(userId, isAnonymous).catch(err => {
      logger.warn('Failed to drain pending messages on connect', { userId, error: err });
    });
    this._emitUnreadCountsSnapshot(socket, userId, isAnonymous).catch(err => {
      logger.warn('Failed to emit unread counts snapshot on reconnect', { userId, isAnonymous, error: err });
    });
```
3. Supprimer ces deux mêmes appels en fin de méthode.
4. Dans MeeshySocketIOManager.test.ts, ajouter `connected: true` au double `makeSocket` et aux trois doubles littéraux `{ emit: jest.fn() }`.
NE PAS remettre en file ce que `drain` a rendu : ces entrées sont DESCELLÉES (chiffrement au repos), les repousser telles quelles écrirait du clair dans Redis.

### Pourquoi cette solution

La fenêtre de perte passe de la durée de l'instantané (1,4 à 16,7 s) à un aller-retour réseau, et les compteurs arrivent en 170 à 174 ms au lieu de 16 758 ms à 3 000 comptes, sans rien ajouter. RESTE À DIRE : les coupures à 0 et 30 ms perdent encore l'entrée, faute d'accusé. Le remède complet est un drain en deux temps, décrit dans le volet conception ; il est plus long et ne doit pas retarder ces dix lignes.

### Témoin à écrire

Nouveau fichier src/socketio/__tests__/drainBeforeSnapshot.test.ts, fourni dans le patch. Cas 1 : `_presenceViewer` ne se résout jamais, et `_drainPendingMessages` et `_emitUnreadCountsSnapshot` doivent quand même être appelés. Cas 2 : `connected: false` et `_presenceViewer` qui se résout, `_drainPendingMessages` ne doit pas être appelé. Les deux sont rouges aujourd'hui et verts après. Piège rencontré : avec une promesse qui ne se résout jamais, le cas 2 est vert sur le code actuel et ne prouve rien.

### Risque et compatibilité

Faible. L'ordre d'arrivée change : `message:new`, `message:pending-delivered` et les compteurs peuvent précéder `presence:snapshot`. Les trois clients fusionnent l'instantané et n'en dépendent pas pour afficher un message.

---

## temps-reel-3 · À chaque connexion, l'instantané de présence lit tous les comptes de la plateforme (salon global) pour servir presque uniquement des « hors ligne »

**Gravité** : critique · **Effort** : M · **État au 2026-12-25** : corrigé (ca39b38ffad) · **Issue** : #26459

**Où** : `src/socketio/MeeshySocketIOManager.ts:1395-1467`, `src/socketio/presence-snapshot-contacts.ts`, `src/services/conversations/ensureGlobalConversationMembership.ts:122`, `src/services/PresenceVisibilityService.ts:198`

**Vérifié dans le code** : services/gateway/src/socketio/MeeshySocketIOManager.ts:1042 appelle presenceSnapshotEntries (socketio/presenceSnapshotEntries.ts), qui part des amis, de l'équipe et, pour un administrateur, des comptes connectés ou actifs depuis peu ; la lecture de tous les salons et presence-snapshot-contacts.ts ont disparu.

### Preuve

LECTURE. Les candidats sont les participants de TOUTES les conversations du lecteur (l.1422). `ensureGlobalConversationMembership` inscrit chaque compte au salon `meeshy`, donc la liste est la population entière. La loi de présence est appliquée ensuite et rend « hors ligne » tout ce qui n'est ni ami ni administrateur.
BANC, compte à 50 conversations, N comptes dans le salon global :
- N = 500 : instantané à 1 448 ms, compteurs à 1 534 ms, 47,6 Ko
- N = 1 000 : 5 535 ms, 5 730 ms, 95 Ko
- N = 3 000 : 16 681 ms, 16 758 ms, 287 Ko, 3 002 entrées dont 0 en ligne
Un compte à une dizaine de conversations subit la même chose (2 091 ms à N = 500). 60 connexions simultanées à 3 000 comptes ont saturé mongod. Machine partagée et chargée : retenir les rapports plus que les valeurs absolues.

### Effet

À 1 000 comptes, chaque ouverture de l'application coûte plusieurs secondes de Mongo et environ 95 Ko au téléphone. Après un redéploiement, tout le monde se reconnecte en même temps et la base sature. Le coût croît plus vite que le nombre de comptes, ce qui contredit l'objectif de monter à 100 000.

### Correctif

1. Créer src/socketio/presenceSnapshotEntries.ts (56 lignes, fourni dans le patch). `presenceSnapshotEntries(deps, viewer)` réunit les identités que la loi PEUT montrer : les amis acceptés ; les collègues si `isPlatformTeam(viewer.role)` ; les identités connectées, invités compris, si `isGlobalAdmin(viewer.role)`. Elle lit `user.findMany` et `participant.findMany` par tranches de 200 ids et rend `{ userId, username, isOnline, lastActiveAt }`.
2. Dans `_emitPresenceSnapshot`, remplacer tout le bloc cache + deux `participant.findMany` par :
```ts
      const viewer = await this._presenceViewer(userId, isAnonymous);
      const entries = viewer ? await presenceSnapshotEntries({
        prisma: this.prisma,
        friendIds: (id) => this.presenceVisibilityService.acceptedFriendIds(id),
        teamIds: async () => [...await this._globalAdminUserIds(), ...await this._moderatorUserIds()],
        connected: () => this.connectedUsers.values(),
        isPresent: (key) => this.authHandler.isPresent(key),
      }, viewer) : [];
      const users = await this._applyPresenceVisibility(viewer, entries);
      socket.emit(SERVER_EVENTS.PRESENCE_SNAPSHOT, { users });
```
3. GARDER `_applyPresenceVisibility` : c'est elle qui protège. La nouvelle liste ne fait que réduire les candidats.
4. Supprimer `presenceSnapshotCache`, sa constante de durée et son `delete` dans le gestionnaire `disconnect`.
5. Supprimer presence-snapshot-contacts.ts et son témoin si `grep -rn presenceSnapshotContactsWhere src` ne trouve plus d'appelant (le patch laisse ces deux fichiers en place).
6. Lancer ensuite gateway-file-size-budget.test.ts : MeeshySocketIOManager.ts perd 64 lignes.

### Pourquoi cette solution

À 3 000 comptes : instantané à 170 ms au lieu de 16 681 (environ 98 fois moins), 3,8 Ko au lieu de 287, 40 entrées au lieu de 3 002. Le coût suit le nombre d'amis, plus la population. Alternatives écartées. (a) Exclure seulement le salon global laisse le même défaut dans toute grande communauté. (b) Allonger le cache de 60 s ne sert pas : il est effacé à chaque déconnexion. (c) Paginer garde la lecture inutile.

### Témoin à écrire

Dans un nouveau src/socketio/__tests__/presenceSnapshotEntries.test.ts : lecteur avec 2 amis dans un salon de 300 comptes, asserter que les ids demandés à `user.findMany` sont exactement les 2 amis, et que `participant.findMany` n'est jamais appelé avec les conversations du lecteur. Rouge aujourd'hui, la lecture portant sur tous les membres. À adapter dans MeeshySocketIOManager.test.ts une fois `connected: true` posé : 15 témoins lisent le cache supprimé, 2 exigent l'absence d'instantané quand il n'y a aucune conversation (il part désormais vide), 2 attendent des invités co-participants. Réécrire ceux de visibilité (ami, inconnu, bloqué, désactivé, ADMIN, MODERATOR), ne pas les supprimer.

### Risque et compatibilité

Un inconnu co-participant n'est plus listé « hors ligne » : il est absent. Vérifié dans les trois clients, qui fusionnent l'instantané et conservent les absents (iOS PresenceManager.ingestSnapshot, web presence-store.putAll, Android PresenceMapReducer.applySnapshot). Un ADMIN voit les identités connectées et ses amis, plus tous les co-participants hors ligne. Les chiffres viennent d'un prototype posé sur la copie compilée ; la version TypeScript du patch compile (`tsc` rend 0) mais n'a pas été repassée au banc, et le prototype ne gardait pas les invités pour un ADMIN.

---

## temps-reel-4 · `niveauxParmi`, `lignesParmi` et `accordsDonnesParmi` coûtent plus que linéairement en nombre de candidats, à cause d'un `OR` de deux `in`

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (ffa6d78b861) · **Issue** : #26459

**Où** : `src/services/friendship.ts:198-215`, `src/services/friendship.ts:228-258`, `src/services/friendship.ts:320-345`

**Vérifié dans le code** : services/gateway/src/services/friendship.ts:198-300 : lireParmi lit les liens du sujet au-delà de 50 candidats et trie en mémoire ; lignesParmi et demandesAccepteesParmi l'emploient, donc niveauxParmi et accordsDonnesParmi aussi.

### Preuve

LECTURE. Prisma sur Mongo traduit `in: [...]` en une disjonction d'égalités, et la requête combine deux branches de N éléments.
MESURE, 40 amis, niveaux rendus vérifiés identiques, requête actuelle puis requête bornée par le sujet :
- 10 candidats : 10 ms puis 4
- 50 : 15 puis 4
- 100 : 23 puis 7
- 200 : 47 puis 3
- 500 : 263 puis 8
- 1 000 : 511 puis 13
Sous charge, l'actuelle a pris 7,9 s à 2 000 candidats et 15,8 s à 3 000.

### Effet

`niveauxParmi` a dix fichiers appelants, dont la présence, l'audience des posts, l'éventail des notifications et les suggestions de mention. Dans un groupe de 500 membres, chaque appel coûte un quart de seconde de base de données au lieu de 8 ms.

### Correctif

Dans src/services/friendship.ts :
1. Au-dessus de `lignesParmi` :
```ts
/** Au-delà, on lit TOUS les liens du sujet et on trie en mémoire : Prisma traduit `in` en une disjonction. */
const LECTURE_PAR_LISTE_MAX = 50;
```
2. Dans `lignesParmi`, AVANT :
```ts
OR: [
  { userLowId: sujet, userHighId: { in: [...autres] } },
  { userHighId: sujet, userLowId: { in: [...autres] } },
],
```
APRÈS :
```ts
OR: autres.length > LECTURE_PAR_LISTE_MAX
  ? [{ userLowId: sujet }, { userHighId: sujet }]
  : [
      { userLowId: sujet, userHighId: { in: [...autres] } },
      { userHighId: sujet, userLowId: { in: [...autres] } },
    ],
```
3. Même remplacement pour `friendRequest.findMany` de `niveauxParmi`, avec `aRapprocher.length` et `[{ senderId: sujet }, { receiverId: sujet }]`.
4. Le patch ne couvre pas la même requête dans `accordsDonnesParmi` : y appliquer la même règle avec `autres.length`, après avoir vérifié que la fonction ne rend que des entrées de `autres`.
Les lignes en trop sont sans effet : `niveauxParmi` ne lit la carte que pour ses candidats (`lues.get(id)`), et `amisAcceptes` fait de même.

### Pourquoi cette solution

32 fois moins à 500 candidats et 39 fois moins à 1 000, avec un résultat identique et les index déjà en place. Le coût dépend du nombre de liens du sujet. Le seuil de 50 garde la requête précise là où elle suffit. Écarté : découper en tranches, qui reste plusieurs fois plus cher et multiplie les allers-retours.

### Témoin à écrire

Dans src/__tests__/unit/services/friendship.test.ts : appeler `niveauxParmi` avec 51 candidats et asserter que le `where` reçu par `userRelation.findMany` ne contient aucun `in` ; asserter que le résultat a exactement les 51 candidats, même si la base rend en plus un lien hors liste. La première assertion est rouge aujourd'hui.

### Risque et compatibilité

Un compte ayant des dizaines de milliers de liens les lirait tous dès 51 candidats ; ce cas n'existe pas à l'échelle actuelle. Les 48 témoins de friendship.test.ts restent verts avec le changement.

---

## temps-reel-5 · Chercher « qui m'a bloqué » parcourt toute la collection User : l'index existe mais Prisma ne peut pas l'utiliser

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (ad390703fd9) · **Issue** : #26459

**Où** : `src/utils/blocking.ts:153-170`, `src/socketio/MeeshySocketIOManager.ts:2776`

**Vérifié dans le code** : services/gateway/src/utils/blocking.ts:153-159 : findBlockerIds lit par findRaw sur blockedUserIds, que l'index existant sert ; getBlockRelatedUserIds passe par elle.

### Preuve

LECTURE. `where: { blockedUserIds: { has: userId } }` (l.159) devient `$expr: { $in: [id, { $ifNull: ['$blockedUserIds', []] }] }`, qu'aucun index multiclé ne sert. Le commentaire « bounded by … @@index([blockedUserIds]) » est faux.
MESURE par `explain` et profileur, index `User_blockedUserIds_idx` présent, 3 003 comptes : la forme Prisma fait un COLLSCAN, 3 003 documents examinés, 0 clé. Le filtre natif `{ blockedUserIds: ObjectId }` fait IXSCAN, 0 document. Médiane 3,98 ms contre 0,85 ms, et l'écart croît avec le nombre de comptes, sur les documents les plus gros de la base.

### Effet

Payé à chaque connexion, chaque déconnexion, chaque ouverture de conversation, et à chaque rediffusion de présence, soit toutes les 4 minutes par compte connecté. À 100 000 comptes, chacun de ces gestes lirait toute la collection User.

### Correctif

Dans src/utils/blocking.ts, `getBlockRelatedUserIds`.
AVANT :
```ts
prisma.user.findMany({
  where: { blockedUserIds: { has: userId } },
  select: { id: true },
}),
```
APRÈS :
```ts
// `has` devient `$expr: { $in }`, que Mongo ne sert par AUCUN index : la lecture brute, si (User_blockedUserIds_idx).
prisma.user.findRaw({
  filter: { blockedUserIds: { $oid: userId } },
  options: { projection: { _id: 1 } },
}) as unknown as Promise<ReadonlyArray<{ _id: { $oid: string } }>>,
```
puis `for (const row of blockers) related.add(row._id.$oid);` au lieu de `row.id`. Corriger le commentaire de la fonction.
Précédents de `findRaw` dans le dépôt : jobs/backfill-search-tokens.ts:68, services/MaintenanceService.ts:623.
Ensuite, ajouter `findRaw: jest.fn().mockResolvedValue([])` au double `prisma.user` des suites qui rougissent.

### Pourquoi cette solution

0 document lu au lieu de toute la collection, sans migration ni nouvel index. Au banc corrigé, une connexion et une déconnexion ne font plus aucun COLLSCAN. Écarté : une carte en mémoire des blocages, à invalider entre passerelles, pour une requête qui coûte 0,85 ms une fois l'index utilisé.

### Témoin à écrire

Dans src/utils/__tests__/blocking.test.ts : asserter que `findRaw` reçoit `{ filter: { blockedUserIds: { $oid: id } }, options: { projection: { _id: 1 } } }`, que les deux sens du blocage sont réunis et que soi n'y figure jamais. Rouge aujourd'hui, `findRaw` n'étant pas appelé.

### Risque et compatibilité

Le code change en cinq lignes, l'effort est dans les doubles de test. Rouges constatés faute de `findRaw` : 5 dans src/utils/__tests__/blocking.test.ts, 2 dans relation-link-manage.test.ts, 7 dans MeeshySocketIOManager.test.ts. Les autres suites touchées n'ont pas été recensées : la fonction a une vingtaine de fichiers appelants. Même défaut hors de ce domaine, à traiter à part : mentionSuggestions.ts:403, contact-recently-active.ts:149, contact-joined.ts:237, callHistoryList.ts:47 et 118, separatedRooms.ts:272.

---

## temps-reel-6 · L'agent ne reçoit jamais les nouveaux messages : son client est donné au gestionnaire après la construction de MessageHandler, qui garde `null`

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26458

**Où** : `src/socketio/MeeshySocketIOManager.ts:554`, `src/socketio/MeeshySocketIOManager.ts:3398-3401`, `src/socketio/handlers/MessageHandler.ts:236`, `src/socketio/handlers/MessageHandler.ts:2013-2032`, `src/server.ts:1020`

**Vérifié dans le code** : services/gateway/src/socketio/MeeshySocketIOManager.ts:2959-2962 : setAgentClient ne range le client que dans le gestionnaire ; MessageHandler.ts:236 garde la valeur nulle reçue à la construction (:513 du gestionnaire), n'a aucun setter, et _notifyAgent (:2014) sort donc toujours.

### Preuve

LECTURE, chaîne complète. Le constructeur du gestionnaire passe `agentClient: this.agentClient` (l.554), qui vaut toujours `null` à cet instant. MessageHandler le copie l.236 et n'a aucun setter. server.ts appelle plus tard `manager.setAgentClient(...)`, qui n'affecte que le champ du gestionnaire (l.3399), relu nulle part. `_notifyAgent` sort donc toujours à sa première ligne : `if (!this.agentClient || …) return;`.
Le témoin existant (MeeshySocketIOManager.test.ts:1033) vérifie seulement que le gestionnaire a rangé le client, d'où son vert.
Côté agent, services/agent/src/server.ts attend `agent:new-message` pour tenir sa fenêtre de messages et déclencher sa réponse à une interpellation. docs/agent-architecture-review.md § 6.1 dit ce signal émis après chaque message créé. `AGENT_HOST` est posé dans les composes de dev, staging et production.
Les messages envoyés par REST ne passent pas par `_notifyAgent` du tout : ses deux seuls appels sont dans MessageHandler.

### Effet

Mentionner un compte piloté par l'agent, ou lui répondre, ne déclenche aucune réaction immédiate. Seul son balayage périodique fonctionne. Rien ne le signale : le journal dit même « ZmqAgentClient wired to SocketIOManager ».

### Correctif

1. Dans src/socketio/handlers/MessageHandler.ts, à côté de `setDeliveryQueue` :
```ts
  setAgentClient(client: ZmqAgentClient): void {
    this.agentClient = client;
  }
```
2. Dans MeeshySocketIOManager.setAgentClient :
```ts
  setAgentClient(client: ZmqAgentClient): void {
    this.agentClient = client;
    this.messageHandler.setAgentClient(client);
    logger.info('[Agent] ZmqAgentClient wired to SocketIOManager');
  }
```
3. Retirer `agentClient: this.agentClient` de la construction l.554 : elle ne transmet jamais que `null`.
4. NE PAS brancher le chemin REST dans le même lot, et surtout pas dans `_broadcastNewMessage` : les réponses de l'agent y passent aussi, et le consommateur n'écarte pas les messages écrits par ses propres comptes. Deux comptes pilotés pourraient se répondre sans fin.

### Pourquoi cette solution

C'est le motif déjà suivi par `setDeliveryQueue`, qui relaie bien à ses handlers. Écarté : passer une fonction `() => this.agentClient`, qui ajoute une seconde convention pour le même besoin.

### Témoin à écrire

Dans MeeshySocketIOManager.test.ts, bloc « setDeliveryQueue / setAgentClient » : ajouter `setAgentClient: jest.fn()` au double de MessageHandler et asserter `expect(mockMessageHandlerInstance.setAgentClient).toHaveBeenCalledWith(fakeClient)` (adapter le nom du double à celui du fichier). Rouge aujourd'hui, la méthode n'étant jamais appelée. Le témoin textuel agentSenderIdentity.test.ts, qui exige exactement deux `await this._notifyAgent(message)`, n'est pas touché.

### Risque et compatibilité

À DÉCIDER AVANT DE FUSIONNER : ce correctif allume une fonction qui n'a jamais tourné par ce chemin. L'agent répondra aux interpellations, avec deux appels LLM à chaque fois. Le réglage global `enabled` et la liste des comptes pilotés le bornent. Vérifier ces réglages en staging d'abord. Les messages de bout en bout restent exclus par `agentMayReadMessage`. Défaut établi par lecture, non rejoué au banc (service agent non lancé).

---

## temps-reel-7 · Mettre un événement en file décode toute la file du destinataire dans Redis, ce qui bloque tous les autres clients Redis

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (6adcf2bfa58) · **Issue** : #26458

**Où** : `src/services/RedisDeliveryQueue.ts:113-146`

**Vérifié dans le code** : services/gateway/src/services/deliveryQueueScripts.ts:150-205 : un index d'identités (HEXISTS, :170) dit s'il y a un doublon ; la file n'est relue que si un doublon existe ou si l'index est à reconstruire, et seule l'entrée qui contient l'identifiant est décodée.

### Preuve

LECTURE. Le script `ENQUEUE_DEDUP_LUA` fait `LRANGE 0 -1` puis `cjson.decode` de CHAQUE entrée, à chaque ajout, pour chercher un doublon. Redis exécute un script à la fois.
MESURE, temps serveur par appel, entrée réelle de 939 octets : file vide 358 µs ; 50 entrées 721 ; 200 entrées 2 419 ; 499 entrées 7 869. Un message vers 490 absents dont la file est pleine occupe Redis 2 616 ms, et le PING d'un autre client a attendu jusqu'à 135 ms.

### Effet

Le salon global compte tous les utilisateurs. Un message y remplit la file de chaque absent, et chaque ajout suivant coûte plus cher jusqu'au plafond de 500. Pendant ce temps, l'adaptateur Socket.IO, les limiteurs et la présence attendent le même Redis.

### Correctif

Dans `ENQUEUE_DEDUP_LUA`.
AVANT :
```lua
for i, entry in ipairs(entries) do
  local ok, decoded = pcall(cjson.decode, entry)
```
APRÈS :
```lua
for i, entry in ipairs(entries) do
  local ok, decoded = false, nil
  if string.find(entry, ARGV[2], 1, true) then ok, decoded = pcall(cjson.decode, entry) end
```
Le quatrième argument `true` est indispensable : il fait une recherche de texte exact, sans motif. Le reste du script ne change pas. La vérification sur l'entrée décodée reste, donc un identifiant présent ailleurs dans le texte ne crée pas de faux doublon.

### Pourquoi cette solution

Environ six fois moins de temps serveur, réponses identiques (nouveau, doublon, édition, édition répétée) et même longueur de file : 673 µs deviennent 165 à 50 entrées, 2 146 deviennent 465 à 200, 5 865 deviennent 975 à 470. Aucune migration : les files existantes restent lisibles. Écarté pour cette étape : un index à part (HASH id vers entrée), qui serait en temps constant mais demande une migration des files et une purge à deux clés.

### Témoin à écrire

Une assertion sur le texte du script ne prouverait que l'implémentation. Écrire plutôt, avec le Redis réel de src/__tests__/helpers/redis-server-suite.ts : file de 499 entrées, 50 ajouts, puis comparer `INFO commandstats` (usec_per_call de eval) à celui obtenu sur une file de 10 entrées ; asserter un rapport inférieur à 8. Mesuré ici sur la file pleine : 16 fois le coût d'une file de 50 avant filtre est à recalibrer sur la machine de CI avant de fixer la borne. Ajouter un cas de comportement : une entrée qui CITE l'identifiant dans son texte sans le porter comme `messageId` n'est pas prise pour un doublon.

### Risque et compatibilité

Faible. Un `dedupKey` contenant un guillemet, un antislash ou un caractère échappé par JSON.stringify ne serait plus trouvé tel quel : vérifier que les clés composées n'en contiennent pas (les identifiants Mongo n'en ont pas). Les dix suites de la file (178 témoins) restent vertes, mais avec un Redis simulé pour la plupart. La mémoire de Redis reste à surveiller quand le nombre de comptes grandit.

---

## temps-reel-8 · Arrêter d'écrire recalcule en base toute l'audience déjà calculée au début de la frappe

**Gravité** : mineur · **Effort** : M · **État au 2026-12-25** : en partie corrigé (cae26969d50) · **Issue** : #26459

**Où** : `src/socketio/handlers/StatusHandler.ts:958`, `src/socketio/handlers/StatusHandler.ts:358`, `src/socketio/handlers/StatusHandler.ts:507-627`, `src/socketio/handlers/StatusHandler.ts:187`

**Vérifié dans le code** : services/gateway/src/socketio/handlers/StatusHandler.ts:415-424 et typingRetraction.ts:26 : la fin de frappe réutilise l'audience montrée au début et ne rejuge que ceux qui l'ont vue ; le commit mesure 4 lectures et 90 documents, contre 6 et 639.

**Ce qui reste** : Il reste 4 lectures par arrêt de frappe au lieu de zéro, le calcul entier demeure pour la portée Sang et les invités, et une personne séparée par un blocage pendant la frappe garde la pastille jusqu'au délai de son client (choix écrit dans le code).

### Preuve

MESURE au profileur Mongo, groupe de 500 membres, 20 amis en ligne.
- premier `typing:start` : 12 opérations Mongo (7 au suivant, l'identité et la conversation étant en cache)
- `typing:stop` : 6 opérations Mongo à chaque fois : 3 lectures User, 1 Participant (378 clés examinées), 1 UserRelation, 1 FriendRequest
LECTURE. `retractTypingIn` (l.958) et `handleSocketDisconnecting` (l.358) rappellent `_typingAudienceVerdict` en entier, alors que `ActiveTyper` retient déjà l'identité et la portée de la rafale.

### Effet

Six lectures par arrêt de frappe, sur le geste le plus fréquent de la messagerie. Second effet : si un blocage survient entre le début et la fin, celui qui a vu « X écrit » ne reçoit pas la fin et garde la pastille jusqu'au délai de sécurité de son client.

### Correctif

1. `_typingAudienceVerdict` rend aussi `audienceKeys` : les clés d'occupants lues (`occupants.keys`) moins celles des comptes exclus. Le déclarer dans la branche `broadcast` du type.
2. Ajouter `audienceKeys?: ReadonlySet<string>` à `ActiveTyper`. Après `_emitTyping(... TYPING_START ...)`, le ranger dans l'entrée de cette socket et de cette conversation, en UNION avec la valeur précédente : qui a reçu un début doit recevoir la fin.
3. Dans `retractTypingIn`, si `tracked.audienceKeys` existe et que la portée n'est pas celle du Sang : relire seulement les occupants (`conversationRoomOccupantKeys`), exclure `ROOMS.user(k)` pour chaque clé présente maintenant, absente de `audienceKeys` et différente de l'auteur, puis émettre `TYPING_STOP`. Aucune lecture Mongo.
4. Sinon (portée Sang, ou second appareil dont le début a été retenu par le limiteur), garder le calcul actuel.
5. Même branche dans `handleSocketDisconnecting`.
6. Si la lecture des occupants échoue, se taire comme aujourd'hui (`withhold`).

### Pourquoi cette solution

0 lecture Mongo au lieu de 6 par arrêt, et la fin atteint exactement ceux qui ont vu le début. Un arrivant entre les deux reste exclu, donc rien de nouveau n'est révélé. Écarté : un cache du verdict par durée, qui pourrait servir un verdict périmé à un DÉBUT de frappe, là où la confidentialité compte.

### Témoin à écrire

Nouveau src/socketio/handlers/__tests__/StatusHandler.stopReusesAudience.test.ts. (1) Début puis fin : `participant.findMany`, `userRelation.findMany` et `friendRequest.findMany` ne sont pas rappelés à la fin (rouge aujourd'hui). (2) Un occupant arrivé entre les deux figure dans les rooms exclues. (3) Un pair bloqué entre les deux reçoit quand même la fin (rouge aujourd'hui).

### Risque et compatibilité

Le coût est mesuré, mais ce correctif n'a PAS été prototypé. Il touche une règle de confidentialité (#21081, #13298, #25240) : le faire relire par l'agent auditeur-adversarial et rejouer toutes les suites StatusHandler.

---

## temps-reel-9 · Code mort : deux barils de réexport et une méthode publique qu'aucune ligne de production n'appelle

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (0f3b286a3d7) · **Issue** : #26462

**Où** : `src/socketio/handlers/index.ts:1`, `src/socketio/utils/index.ts:1`, `src/socketio/utils/__tests__/index.test.ts:15`, `src/socketio/MeeshySocketIOManager.ts:3252`

**Vérifié dans le code** : services/gateway/src/socketio/handlers/index.ts, socketio/utils/index.ts et son test n'existent plus ; une recherche de isUserConnected dans src ne rend rien.

### Preuve

RECHERCHE dans src. `socketio/handlers/index.ts` n'a aucun importateur. `socketio/utils/index.ts` n'est importé que par son propre test. `isUserConnected` du gestionnaire n'a aucun appelant de production, trois appels dans MeeshySocketIOManager.test.ts (l.823, 843, 847).

### Effet

Aucun effet pour l'utilisateur. Une cinquantaine de lignes et un test à tenir à jour pour rien, et deux chemins d'import concurrents pour les mêmes fonctions.

### Correctif

1. Rejouer `grep -rnE "socketio/handlers'|from '\./handlers'|socketio/utils'|from '\.\./utils'|\.isUserConnected\(" src --include=*.ts` et confirmer qu'il ne reste que des tests.
2. Supprimer les deux fichiers `index.ts` et `utils/__tests__/index.test.ts`.
3. Supprimer `isUserConnected` du gestionnaire et ses trois assertions.
4. NE PAS supprimer `unqueuedFamilyVerdict.ts` ni `clientReceive.ts` : ils semblent inutilisés, mais ce sont des tables de types gardées par des témoins.
5. `npx tsc --noEmit`, puis la suite du gestionnaire.

### Pourquoi cette solution

Suppression pure, sans remplacement : le reste du code importe déjà les fichiers directement.

### Témoin à écrire

Pas de nouveau témoin : `tsc --noEmit` rougirait s'il restait un importateur.

### Risque et compatibilité

Très faible. Les tests qui listent les fichiers de socketio/utils (undoable-budget-single-core-ratchet) sont à rejouer.
