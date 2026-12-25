# Messagerie, second passage

6 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## messagerie-complet-1 · Le créateur d'un groupe qui compte au moins un autre administrateur ne peut ni le quitter ni le supprimer pour lui (erreur 500), et reste membre créateur du salon quand on le retire de la communauté : la requête de succession utilise un filtre JSON que Prisma refuse sur MongoDB

**Gravité** : critique · **Effort** : S · **État au 2026-12-25** : corrigé · **Issue** : #26493

**Où** : `src/services/conversations/creatorSuccession.ts:304`, `src/services/conversations/creatorSuccession.ts:314`, `src/routes/conversations/leave.ts:126`, `src/routes/conversations/delete-for-me.ts:128`, `src/services/conversations/communitySalonExit.ts:368`, `src/__tests__/unit/services/conversations/creatorSuccession.test.ts:411`

**Vérifié dans le code** : services/conversations/creatorSuccession.ts:304-313 ne filtre plus `context` en base ; le tri par conversation se fait après lecture. Une garde (prisma-json-path-filter-guard.test.ts) refuse le retour de ce filtre.

### Preuve

Code (creatorSuccession.ts:304-319), exécuté dès qu'il reste un administrateur :
  const traces = await prisma.notification.findMany({ where: { userId: {...}, type: {...}, context: { path: ['conversationId'], equals: conversationId } }, ... })
Le filtre `path` n'existe pas avec le connecteur MongoDB de Prisma (il n'offre que equals / not / isSet). TypeScript ne le voit pas, car l'objet est accepté comme une valeur JSON.

Preuve 1, vrai client Prisma 6.19.3 et vrai mongod (zones/messagerie-complet/deux.cjs) : groupe {creator, admin, member}, appel de performConversationDeleteForMe pour le créateur :
  PrismaClientValidationError: Invalid `prisma.notification.findMany()` invocation ... Unknown argument `path`. Did you mean `not`?
    at resoudreSuccessionDuCreateur (creatorSuccession.js:256)
    at performConversationDeleteForMe (delete-for-me.js:111)
Le même groupe SANS administrateur passe.

Preuve 2 (exit.cjs) : exitCommunitySalonsOf sur deux salons d'une communauté, l'un avec un administrateur, l'autre sans. Journal : « Community salon exit failed ... PrismaClientValidationError ». Résultat : le salon avec administrateur garde {userId:1, role:'creator', isActive:true}, l'autre est bien quitté.

Pourquoi personne ne l'a vu : le test unitaire « BORNE ses lectures, et cadre la trace sur CETTE conversation » (creatorSuccession.test.ts:411) utilise un faux Prisma et EXIGE `context: { path: ['conversationId'], equals: 'c-1' }`, donc il fige l'appel invalide.

### Effet

1) Un créateur de groupe qui a nommé un administrateur touche « Quitter » ou « Supprimer » : réponse 500 à chaque essai, il ne peut jamais partir. 2) Une personne retirée d'une communauté privée, ou qui la quitte, et qui a créé un salon où il y a un administrateur, garde sa ligne active : elle continue de lire et d'administrer le salon. L'erreur est seulement journalisée, la route répond succès, et la réconciliation horaire échoue de la même façon parce qu'elle appelle la même fonction.

### Correctif

Dans src/services/conversations/creatorSuccession.ts, retirer le filtre JSON. Le tri par conversation est déjà fait juste après, en mémoire, par `memeConversation(trace.context, conversationId)`.

AVANT (l. 304-319) :
  const traces = await prisma.notification.findMany({
    where: {
      userId: { in: identifiantsAdmins },
      type: { in: [...TYPES_DE_CHANGEMENT_DE_RANG] },
      // Cadré sur CETTE conversation par la BASE ... (commentaire)
      context: { path: ['conversationId'], equals: conversationId },
    },
    select: { userId: true, createdAt: true, context: true, metadata: true },
    orderBy: { createdAt: 'asc' },
    take: PLAFOND_TRACES,
  })

APRÈS :
  const traces = await prisma.notification.findMany({
    where: {
      userId: { in: identifiantsAdmins },
      type: { in: [...TYPES_DE_CHANGEMENT_DE_RANG] },
      // Pas de filtre sur `context` : le connecteur MongoDB de Prisma refuse `path`
      // (« Unknown argument `path` »). `memeConversation` cadre le fil ci-dessous.
    },
    select: { userId: true, createdAt: true, context: true, metadata: true },
    orderBy: { createdAt: 'asc' },
    take: PLAFOND_TRACES,
  })

Corriger aussi le commentaire de PLAFOND_TRACES (l. 220-233), qui affirme que le `where` filtre sur le fil.
Dans creatorSuccession.test.ts, test « BORNE ses lectures » (l. 411) : remplacer l'attente `where: objectContaining({ context: {...} })` par une attente sur `userId` et `type`, et ajouter `expect(appel.where).not.toHaveProperty('context')`.

### Pourquoi cette solution

Une ligne retirée, aucun code nouveau. J'ai exécuté la version corrigée sur le vrai mongod (fix1.cjs, deux administrateurs, trois traces dont une d'un autre fil) : l'administrateur promu le premier dans CE fil est bien élu. La requête suit l'index [userId, type, createdAt, id] existant. Seul effet du retrait : le plafond de 2 000 traces couvre tous les fils de ces administrateurs ; au-delà, la règle retombe sur la date d'arrivée, comme déjà prévu. Alternative écartée : lire par $runCommandRaw avec 'context.conversationId' ; exacte mais il faut convertir identifiants et dates à la main, pour un volume minuscule.

### Témoin à écrire

1) Garde de source, nouveau fichier src/__tests__/prisma-json-path-filter-guard.test.ts : parcourir src/**/*.ts hors tests et vérifier qu'aucun fichier ne contient /\b(context|metadata|actor|delivery|payload)\s*:\s*\{\s*path\s*:/. Rouge avant : trois occurrences (creatorSuccession.ts:314, retractMentionNotifications.ts:71 et 72). 2) Dans creatorSuccession.test.ts, un double dont notification.findMany LÈVE si where.context contient `path` (comme le vrai client), avec un administrateur restant : on attend { kind: 'transfer' }. Rouge avant : l'appel lève.

### Risque et compatibilité

Faible. Aucun contrat client ne change : la route rend enfin 200 au lieu de 500. Les lignes déjà en base relèvent de la réconciliation des salons.

---

## messagerie-complet-3 · La liste des membres et la fiche d'un membre servent la présence de la ligne de participation, jamais mise à jour pour un compte inscrit : un ami en ligne y est « hors ligne », vu pour la dernière fois le jour de son arrivée dans la conversation

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (3a73d803868) · **Issue** : #26479

**Où** : `src/routes/conversations/participants-reads.ts:283`, `src/routes/conversations/participants-reads.ts:465`, `src/routes/conversations/participants-reads.ts:596`, `src/routes/conversations/core-detail.ts:576`, `src/routes/conversations/participants-presence.ts:57`, `src/routes/conversations/participants-presence.ts:149`, `src/routes/conversations/participants-presence.ts:194`, `src/routes/conversations/participant-activity.ts:29`, `../../packages/shared/utils/participant-helpers.ts:295`

**Vérifié dans le code** : packages/shared/utils/participant-helpers.ts:322 prend la présence d'un inscrit sur son compte. La fiche (participants-reads.ts:596), le détail (core-detail.ts:565), la synchronisation (sync/participants.ts:165) et le filtre « en ligne » (participants-reads.ts:232) suivent la même règle. d7f27f7df12 affine le filtre.

### Preuve

Seuls les invités anonymes écrivent Participant.isOnline et lastActiveAt : MaintenanceService.updateAnonymousOnlineStatus, StatusService (branche isAnonymous), guest-sessions.ts:113. Pour un inscrit, l'écriture va sur User (MaintenanceService.updateUserOnlineStatus). Participant.isOnline reste donc à son défaut false, et lastActiveAt à sa date de création.

La correction existe déjà pour la liste des conversations : participantActivity() (#9071), appelée uniquement par core-list.ts. serializeConversationParticipant (participant-helpers.ts:295 et 312) lit encore `participant.isOnline` et `participant.lastActiveAt`, alors que participantListUserSelect charge user.isOnline et user.lastActiveAt pour rien.

Mesure (pres.cjs, vrai Prisma, visibilité entière) après updateUserOnlineStatus(ami, true) :
  User { isOnline: true, lastActiveAt: 2026-12-25T11:33:25Z }
  servi par la liste des membres { isOnline: false, lastActiveAt: 2026-06-01T00:00:00Z } (sa date d'arrivée)
  ?onlineOnly=true, liste complète : 0 ligne ; liste des 99 plus actifs : 0 ligne

iOS lit ces deux champs dans ParticipantsView.swift:293 et ConversationInfoMemberRow.swift:30 dès que l'état en direct n'est pas connu (PresenceManager.resolvedState).

### Effet

Un proche ouvre la liste des membres ou la fiche : la personne, connectée à cet instant, apparaît hors ligne et « vue il y a six mois ». Le filtre onlineOnly ne rend jamais un compte inscrit. Le détail d'une conversation a le même défaut pour lastActiveAt.

### Correctif

1) packages/shared/utils/participant-helpers.ts : ajouter `readonly isOnline?: boolean | null; readonly lastActiveAt?: Date | null;` au type `user` de SerializableParticipantRow, et déplacer ici la fonction participantActivity (corps inchangé, exportée). participant-activity.ts devient `export { participantActivity } from '@meeshy/shared/utils/participant-helpers';`.

2) Dans serializeConversationParticipant.
AVANT (l. 295) : const effectiveOnline = liveOnline === undefined ? participant.isOnline ?? false : liveOnline;
APRÈS :
  const activity = participantActivity({ ...participant, userId: participant.userId ?? null });
  const effectiveOnline = liveOnline === undefined ? activity.isOnline ?? false : liveOnline;
AVANT (l. 312) : presence?.showLastSeenTimestamp === true ? participant.lastActiveAt ?? null : null,
APRÈS : presence?.showLastSeenTimestamp === true ? activity.lastActiveAt : null,

3) participants-reads.ts:465 : ajouter `isOnline: true, lastActiveAt: true` au select de `user`. L. 596 :
AVANT : { isOnline: participant.isOnline ?? null, lastActiveAt: participant.lastActiveAt ?? null },
APRÈS : participantActivity(participant),

4) sharing-invite.ts:72 (INVITED_MEMBER_INCLUDE), core-selects.ts (conversationDetailInclude.participants, select de `user`) et core-lifecycle.ts:772 : ajouter `isOnline: true, lastActiveAt: true` au select de `user`. Les deux champs restent côté serveur ; dans core-lifecycle, vérifier que le schéma de réponse ne laisse pas sortir `user.isOnline`, sinon le retirer dans gateParticipantsPresence.

5) core-detail.ts:576-577 : `const activity = participantActivity(m);`, puis remplacer m.isOnline par activity.isOnline et m.lastActiveAt par activity.lastActiveAt. Même remplacement dans gateParticipantsPresence (participants-presence.ts:194-195).

6) participants-presence.ts:57, sélection « en ligne » :
export async function onlineOnlyWhere(prisma: PrismaClient, scope: OnlineOnlyScope) {
  const online = await prisma.user.findMany({
    where: { isOnline: true, ...(scope === 'everyone' ? {} : { id: { in: [...scope] } }) },
    select: { id: true },
  });
  const accounts = { userId: { in: online.map((user) => user.id) } };
  return scope === 'everyone' ? { OR: [accounts, { type: 'anonymous', isOnline: true }] } : accounts;
}
L'attendre à participants-reads.ts:232 (`await onlineOnlyWhere(prisma, onlineOnlyFilter)`). L. 149 : remplacer `p.isOnline` par `participantActivity(p).isOnline`.

Reconstruire packages/shared (bun run build) avant les suites de la passerelle.

### Pourquoi cette solution

Une seule règle, celle que #9071 a déjà posée pour la liste des conversations, appliquée à la fabrique commune : la liste des membres, le changement de rôle, l'invitation et l'administration en profitent d'un coup. Aucune requête de plus sur la liste, car user.isOnline est déjà chargé. La lecture ajoutée pour onlineOnly suit l'index User [isOnline, lastActiveAt]. Alternative écartée : recopier la présence sur chaque participation, soit une écriture par conversation à chaque connexion.

### Témoin à écrire

packages/shared/__tests__/utils/serialize-conversation-participant.test.ts : un inscrit avec participant.isOnline=false et lastActiveAt = arrivée, user.isOnline=true et lastActiveAt = maintenant ; on attend true et maintenant. Rouge avant : false et la date d'arrivée. Même témoin pour la fiche dans src/__tests__/unit/routes/participants.test.ts. Les fixtures existantes (registeredRow, createParticipant) portent la présence sur la participation : la déplacer sur `user`, sinon elles rougissent à raison. Les tests onlineOnly qui attendent `where.isOnline` sont à réécrire.

### Risque et compatibilité

Les portes de présence (presenceFor, applyPresenceVisibilityAsOffline) s'appliquent après et ne changent pas : on sert la bonne valeur sous la même garde. Relire que personne d'autre que les ayants droit ne la reçoit, puisque la valeur devient réelle là où elle était toujours fausse. Clients : mêmes champs, mêmes types.

### Correction apportée par la contre-vérification

Appliquer le correctif proposé, plus : dans src/routes/sync/participants.ts, ajouter `isOnline: true, lastActiveAt: true` à `syncParticipantSelect.user.select`, et dans `syncParticipantPlan.columns` déclarer `isOnline: ['user','isOnline']` et `lastActiveAt: ['user','lastActiveAt']`. Partout où `user` est rechargé avec ces deux champs, les retirer de l'objet `user` servi : la présence ne doit sortir que par la porte de visibilité (amis, soi, administrateurs). Ajouter un témoin sur /sync, et un témoin où un non-ami ne reçoit rien.

**À coordonner avec** : Suite de #9071, qui n'a corrigé que la liste des conversations ; aucune PR ouverte

---

## messagerie-complet-4 · Quitter l'écran d'une conversation relit tous les accusés de lecture du lecteur dans ce fil, faute d'index sur exactReadAt

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (cfa517b2322) · **Issue** : #26461

**Où** : `src/services/messaging/afterReadDeparture.ts:48`, `src/socketio/afterReadDepartureWiring.ts:133`, `../../packages/shared/prisma/schema.prisma:1879`, `../../packages/shared/prisma/migrations/2026-12-26-hot-read-indexes.mongodb.js:39`

**Vérifié dans le code** : packages/shared/prisma/schema.prisma:1880 déclare (conversationId, participantId, exactReadAt), et la migration 2026-12-26-hot-read-indexes.mongodb.js:59 crée cet index.

**Ce qui reste** : Jouer la migration.

### Preuve

readAfterReadIdsAtDeparture filtre conversationId + participantId + exactReadAt entre deux dates, et trie par (exactReadAt, id). Aucun index de MessageStatusEntry ne contient exactReadAt (schema.prisma:1870-1880) : MongoDB lit donc tous les accusés du lecteur dans le fil. L'en-tête de la fonction affirme l'inverse (« son coût suit ce qui a été lu pendant la visite, pas la taille du fil »).

Mesure (depart.cjs, fonction compilée, 12 000 accusés dont 10 000 au lecteur, 5 lus pendant la visite) :
  sans index : docs 10000, clés 10000, rendus 5, 203 ms, IXSCAN { participantId, conversationId }
  avec (conversationId, participantId, exactReadAt) : docs 5, clés 5, rendus 5, 8 ms

Fréquence : onDeparture part à chaque fin de consultation (viewing:stop, conversation:leave, déconnexion), que le fil contienne ou non un message « après lecture ». Le web l'émet dans apps/web/src/lib/api/conversation-viewing.ts:345 et 354, iOS dans ConversationViewingReporter.swift.

### Effet

Dans un fil ancien, chaque retour à la liste coûte une lecture de toute l'histoire du lecteur, pour ne presque jamais rien trouver. Le coût grandit avec l'ancienneté des comptes et s'additionne quand beaucoup de personnes passent d'un fil à l'autre.

### Correctif

1) packages/shared/prisma/schema.prisma, modèle MessageStatusEntry, après la l. 1879, ajouter :
  @@index([conversationId, participantId, exactReadAt], map: "MessageStatusEntry_conversationId_participantId_exactReadAt_idx") // Départ d'une conversation : ce qui a été lu pendant la visite

2) packages/shared/prisma/migrations/2026-12-26-hot-read-indexes.mongodb.js, tableau `specs`, ajouter (si ce script a déjà été joué, créer un script daté sur le même modèle) :
  { collection: 'MessageStatusEntry', name: 'MessageStatusEntry_conversationId_participantId_exactReadAt_idx', key: { conversationId: 1, participantId: 1, exactReadAt: 1 } },

3) Régénérer le client : cd packages/shared && npx prisma generate --generator client. Jouer le script sur le staging d'abord ; en production, avec le feu vert du porteur, car la passerelle ne crée aucun index au démarrage.

### Pourquoi cette solution

10 000 documents lus deviennent 5, sans toucher au code ni au comportement. Coût : une clé de plus par accusé écrit. Il peut être compensé dans un lot séparé en retirant les index [conversationId] et [participantId] du même modèle, qui sont des préfixes exacts de deux index composés. Alternative écartée : utiliser l'index existant sur readAt ; readAt peut être bien antérieur à exactReadAt, donc il ne borne pas la lecture.

### Témoin à écrire

src/__tests__/unit/migrations/hot-read-indexes-migration.test.ts : ajouter un cas « MessageStatusEntry reçoit l'index du départ » qui vérifie la clé { conversationId: 1, participantId: 1, exactReadAt: 1 } créée par le script, et que le schéma déclare le même index. Rouge avant : clé absente.

### Risque et compatibilité

Construction d'un index sur une grosse collection : hors pic, sauvegarde vérifiée d'abord. Aucun effet sur les clients.

---

## messagerie-complet-6 · Retirer une mention d'un post ne retire jamais sa notification : la recherche utilise le même filtre JSON refusé par Prisma, et l'erreur est avalée

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé · **Issue** : #26493

**Où** : `src/services/posts/retractMentionNotifications.ts:66`, `src/services/posts/retractMentionNotifications.ts:71`, `src/services/posts/retractMentionNotifications.ts:72`, `src/services/posts/postMentions.ts:306`

**Vérifié dans le code** : services/posts/retractMentionNotifications.ts:30-35 passe par `retractNotificationsMatching`, qui cherche `context.postId` et `metadata.postId` par une lecture brute acceptée par MongoDB.

### Preuve

Fichier hors de ma liste, trouvé en cherchant les autres usages du filtre fautif du premier constat. L. 70-73 : `OR: [{ context: { path: ['postId'], equals: params.postId } }, { metadata: { path: ['postId'], equals: params.postId } }]`, dans un try/catch qui appelle seulement onError.

Exécution (exit.cjs, vrai client et vrai mongod) avec une notification 'user_mentioned' qui porte le bon postId :
  onError: Unknown argument `path`. Did you mean `not`? Available options are marked with ?.
  notifications de mention restantes 1

Les fonctions voisines (retractPostNotifications.ts, retractCommentNotifications.ts) passent par $runCommandRaw et fonctionnent. Le test unitaire utilise un faux findMany, donc il est vert.

### Effet

L'auteur modifie son post et retire une personne. Elle perd l'accès au post, mais garde la notification, l'extrait et la pastille non lue ; la toucher mène à un contenu introuvable. La fonction n'a jamais eu d'effet.

### Correctif

Dans src/services/posts/retractMentionNotifications.ts.
AVANT (l. 43) : export type RetractMentionPrisma = Pick<PrismaClient, 'notification'>;
APRÈS : export type RetractMentionPrisma = Pick<PrismaClient, 'notification' | '$runCommandRaw'>;

Remplacer les l. 66-78 (const rows = await params.prisma.notification.findMany({...})) par :
    const raw = (await params.prisma.$runCommandRaw({
      find: 'Notification',
      filter: {
        userId: { $in: params.departedUserIds.map((id) => ({ $oid: id })) },
        type: { $in: [...MENTION_TYPES] },
        $or: [{ 'context.postId': params.postId }, { 'metadata.postId': params.postId }],
      },
      projection: { _id: 1, userId: 1, 'delivery.pushSent': 1 },
      singleBatch: true,
      batchSize: 1000,
    })) as { cursor?: { firstBatch?: ReadonlyArray<{ _id: RawId; userId: RawId; delivery?: unknown }> } };
    const rows = (raw.cursor?.firstBatch ?? []).map((row) => ({ id: rawId(row._id), userId: rawId(row.userId), delivery: row.delivery }));
et ajouter en tête de fichier :
  type RawId = string | { readonly $oid: string };
  const rawId = (value: RawId): string => (typeof value === 'string' ? value : value.$oid);
La suite (deleteMany par ids, annonce) ne change pas.

### Pourquoi cette solution

Même méthode que les deux fonctions sœurs, qui marchent. J'ai vérifié la requête sur le vrai mongod : elle rend la ligne attendue. Alternative écartée : charger toutes les mentions de la personne et trier en mémoire, coût qui grandit avec son historique.

### Témoin à écrire

src/__tests__/unit/services/posts/retractMentionNotifications.test.ts : le double expose $runCommandRaw ; vérifier que le filtre contient 'context.postId' et 'metadata.postId', puis que deleteMany reçoit les ids rendus. Rouge avant : $runCommandRaw n'est jamais appelé. La garde de source du premier constat couvre aussi ce fichier.

### Risque et compatibilité

Faible. postMentions.test.ts emploie sans doute un double sans $runCommandRaw : l'ajouter. Les notifications concernées disparaissent chez les personnes retirées, ce qui est le but affiché du code.

### Correction apportée par la contre-vérification

Prendre la version de social-complet#2, qui est complète : ajouter `'$runCommandRaw'` au `Pick` de PostMentionPrisma (src/services/posts/postMentions.ts:46), et adapter les doubles de postMentions.test.ts ainsi que le test qui fige `path`. Un seul lot pour les deux constats.

---

## messagerie-complet-7 · Les suggestions d'amis lisent toutes les participations de chaque candidat puis tous leurs messages directs, seulement pour savoir s'il en existe un

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26473

**Où** : `src/services/conversations/directExchange.ts:16`, `src/services/conversations/directExchange.ts:28`, `src/services/friendSuggestions/FriendSuggestionService.ts:442`, `src/services/friendSuggestions/FriendSuggestionService.ts:58`

**Vérifié dans le code** : services/conversations/directExchange.ts:16 part encore de toutes les participations des candidats, et la ligne 28 regroupe tous les messages échangés.

### Preuve

directExchange.ts:16 : `participant.findMany({ where: { userId: { in: candidats }, conversation: { type: 'direct' } } })` lit chaque participation de chaque candidat et joint sa conversation. L. 28 : `message.groupBy({ by: ['conversationId'], where: { senderId: { in: [...] }, messageSource: 'user' } })` parcourt tous les messages échangés.

Mesure (ml.cjs), 20 candidats, 60 conversations chacun, 20 tête-à-tête de 400 messages :
  Participant docs 2400, clés 2401, rendus 20
  Message docs 8000, clés 8000, rendus 20
Avec la version proposée (ml-fix.cjs) : Participant 40 + 40, Message 20 fois 1 document. Même résultat (20 personnes).

Appelé une fois à chaque ouverture des suggestions (stillAvailable, jusqu'à 500 lignes de journal) et une seconde fois à la première ouverture du jour (jusqu'à 300 candidats).

### Effet

Avec 300 candidats présents chacun dans une cinquantaine de conversations, l'écran des suggestions fait lire environ 15 000 participations et autant de conversations, plus l'historique direct. Le coût suit la vie des candidats, pas celle du lecteur.

### Correctif

Remplacer le corps de directlyWrittenAmong après la première garde :
  const mine = await prisma.participant.findMany({
    where: { userId, conversation: { type: 'direct' } },
    select: { conversationId: true },
  });
  if (mine.length === 0) return [];
  const others = await prisma.participant.findMany({
    where: { conversationId: { in: mine.map((row) => row.conversationId) }, userId: { in: [...candidateIds] } },
    select: { userId: true, conversationId: true },
  });
  const spoken = await Promise.all(
    others.map(async (row) => {
      const message = await prisma.message.findFirst({
        where: { conversationId: row.conversationId, messageSource: 'user' },
        select: { id: true },
      });
      return message ? row.userId : null;
    }),
  );
  return [...new Set(spoken.filter((id): id is string => id !== null))];
Corriger l'en-tête (« Quatre lectures au plus ») : deux lectures, plus une par tête-à-tête commun.

### Pourquoi cette solution

On part du lecteur (ses propres tête-à-tête) et on s'arrête au premier message. 10 420 documents lus deviennent 100 sur le banc. L'index Message [conversationId, messageSource] existe déjà. Alternative écartée : Conversation.firstMessageSentAt, plus rapide mais absent des anciennes conversations selon les commentaires du dépôt.

### Témoin à écrire

Nouveau src/__tests__/unit/services/conversations/directExchange.test.ts : (a) la première lecture de participations porte sur `userId` = lecteur, pas sur la liste des candidats ; (b) `message.groupBy` n'est jamais appelé ; (c) un tête-à-tête sans message ne compte pas. (a) et (b) sont rouges avant.

### Risque et compatibilité

Faible. Les doubles de FriendSuggestionService.test.ts qui répondent à message.groupBy sont à adapter. Un lecteur ayant des centaines de tête-à-tête AVEC des candidats lancerait autant de petites lectures ; cas rare, car les amis sont exclus avant.

---

## messagerie-complet-8 · getPredictedModelType est exportée par les conversations sans aucun appelant ; la copie utilisée vit dans la route de traduction

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26462

**Où** : `src/routes/conversations/utils/identifier-generator.ts:78`, `src/routes/translation.ts:43`, `src/__tests__/unit/routes/identifier-generator.test.ts:182`

**Vérifié dans le code** : routes/conversations/utils/identifier-generator.ts:78 exporte toujours `getPredictedModelType`, importée seulement par son test ; la production utilise la copie de routes/translation.ts:43.

### Preuve

`grep -rn getPredictedModelType src` : la définition exportée à identifier-generator.ts:78 n'est importée que par identifier-generator.test.ts:25. Les deux appels de production (translation.ts:326 et 385) visent la fonction locale de translation.ts:43. Un diff des deux corps ne montre que le mot `export`.

### Effet

Aucun effet pour l'utilisateur. Changer les seuils au mauvais endroit laisserait les tests verts et la production inchangée.

### Correctif

1) Supprimer identifier-generator.ts:75-82 (le commentaire « Fonction utilitaire pour prédire le type de modèle » et la fonction).
2) Dans identifier-generator.test.ts, supprimer l'import `getPredictedModelType` (l. 25) et le bloc `describe('getPredictedModelType')` (l. 182 à la fin de ce bloc).
La fonction utilisée reste couverte par translation-routes-extended.test.ts.

### Pourquoi cette solution

Moins de code, une seule définition. Alternative écartée : importer la version exportée depuis translation.ts, ce qui ferait dépendre la traduction d'un utilitaire d'identifiants de conversation.

### Témoin à écrire

Pas de témoin neuf. Vérification : `grep -rn getPredictedModelType src` ne montre plus que translation.ts et sa suite, et tsc passe.

### Risque et compatibilité

Aucun.
