# Motifs transverses

9 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## motifs-transverses-2 · Accepter une amitié peut rouvrir la conversation supprimée des deux personnes, ou une conversation vide qui n'est à personne

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (d84316e3500) · **Issue** : #26473

**Où** : `src/routes/directory/friend-request-answer.ts:362`, `src/routes/directory/friend-request-answer.ts:313`

**Vérifié dans le code** : services/gateway/src/services/conversations/pairDirectConversation.ts, appelé par friend-request-answer.ts et bringConversation.ts : ni supprimée, ni sans membre, ni quittée (témoin sur MongoDB réel).

### Preuve

`conversationDirecte` cherche `{ type: 'direct', participants: { every: { userId: { in: [aId, bId] } } } }`. « Tous les membres sont A ou B » est vrai aussi quand il n'y a AUCUN membre, et rien n'écarte une conversation obsolète (`deletedAt` posé, purge à 48 h).

Script zones/balayage/amis.cjs, même requête :
- ancien tête-à-tête supprimé : rend « OBSOLETE, purge programmee » ;
- ancien supprimé ET un vivant : rend encore l'obsolète ;
- une conversation directe sans membre quelque part sur la plateforme : rend cette orpheline.

Coût : 97 ms et 4 500 documents lus pour 1 500 tête-à-tête, contre 6 ms et 4 documents en partant des participations.

La règle de la paire existe déjà ailleurs : `services/conversations/directPair.ts` exige deux participations actives et `NOT_OBSOLETE`. Ce site ne l'utilise pas.

### Effet

Deux personnes suppriment leur conversation, se retirent, puis redeviennent amies dans les 48 h : la réponse et l'événement d'amitié acceptée portent l'identifiant de la conversation supprimée. Aucune nouvelle conversation n'est créée, et celle qu'on leur rend sera effacée. Si une conversation directe sans membre existe, toutes les nouvelles amitiés sans conversation commune reçoivent le même identifiant étranger.

### Correctif

Dans `friend-request-answer.ts`, importer `directLookupWheres` et `firstFound` depuis `../../services/conversations/directPair`.

Avant :
```ts
const existante = await fastify.prisma.conversation.findFirst({
  where: { type: 'direct', participants: { every: { userId: { in: [aId, bId] } } } },
  select: { id: true, identifier: true, type: true },
});
```
Après :
```ts
const pair = { userId: aId, peerId: bId };
const existante = await firstFound(directLookupWheres(pair, { plaintext: false }), (where) =>
  fastify.prisma.conversation.findFirst({
    where,
    orderBy: { lastMessageAt: 'desc' },
    select: { id: true, identifier: true, type: true },
  }));
```
Quand lot/lecture sera fusionné, remplacer `firstFound(…)` par `firstSharedFound(fastify.prisma, pair, …)`, qui part des participations et rend la lecture rapide. Le reste de la fonction ne change pas.

### Pourquoi cette solution

Une seule définition du « tête-à-tête de la paire » pour la création de conversation, le talkie et l'amitié. Écarté : ajouter seulement `deletedAt` au `every`, car l'orpheline et le parcours de toutes les conversations resteraient.

### Témoin à écrire

`src/__tests__/unit/routes/directory/friend-accept-direct-conversation.test.ts`, sur MongoDB réel ou une fausse base qui évalue `every` sur une liste vide. Trois cas : ancien tête-à-tête obsolète, donc une NOUVELLE conversation ; obsolète + vivant, donc le vivant ; orpheline sans membre, donc une nouvelle conversation. Rouges avant : les trois rendent la mauvaise conversation.

### Risque et compatibilité

Un tête-à-tête que l'un des deux a quitté n'est plus réutilisé : une nouvelle conversation s'ouvre, comme le fait déjà `POST /conversations`. Compatible avec les clients (même forme de réponse).

### Correction apportée par la contre-vérification

Reprendre la forme de services/bring/bringConversation.ts : `firstFound(directLookupWheres({ userId: aId, peerId: bId }, { plaintext: false }), (where) => highestRankedConversation((stream) => prisma.conversation.findFirst({ where: { ...where, ...stream.where }, orderBy: stream.orderBy, select: { ...RANK_SELECT, identifier: true, type: true } })))`, puis ne rendre que id, identifier et type. firstFound dehors, le rang dedans.

---

## motifs-transverses-3 · Partager, modifier ou republier une publication pendant qu'on la regarde échoue en 500

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (def5f3d13d7) · **Issue** : #26475

**Où** : `src/services/PostService.ts:1517`, `src/services/PostService.ts:1084`, `src/services/PostService.ts:1246`, `src/routes/posts/share.ts:118`

**Vérifié dans le code** : services/PostService.ts : le partage écrit son compteur hors transaction, la modification et la republication passent par `withRetry` ; témoin services/__tests__/postWritesUnderViews.mongo.test.ts (cinq vues simultanées).

### Preuve

Ces trois gestes écrivent le document `Post` dans une transaction interactive, sans rejeu, pendant que chaque vue incrémente `viewCount` sur le même document. MongoDB rejette alors la transaction avec P2034.

Partage (partage.cjs) : 1 partage + 5 vues simultanées, 10 essais sur 10 rejetés ; 2 partages simultanés sans aucune vue, 10 sur 20 rejetés ; la forme tableau de `$transaction` échoue autant ; deux écritures simples, 0 rejet.

Modifier et republier (edition2.cjs, 12 essais par cas) :
- modifier, 1 vue simultanée : 8 rejets ; 3 vues : 12 ;
- republier, 1 vue simultanée : 10 rejets ; 3 vues : 12 ;
- écriture simple, 5 vues : 0 rejet ;
- republier avec `withRetry`, 5 vues : 0 rejet.

En flux continu, 20 vues par seconde : 0 rejet sur 20 ; 50 vues par seconde : 4 et 6 rejets sur 20.

### Effet

Plus une publication est regardée, plus son auteur a de mal à la corriger ou à la republier, et plus le bouton Partager échoue. iOS appelle ce partage avec `generateLink: true` depuis le détail d'un post et les réels.

### Correctif

1. `shareWithTrackingLink` (ligne 1517) : supprimer la transaction.

Avant : `const created = await this.prisma.$transaction(async (tx) => { const link = await tx.trackingLink.create({…}); const updated = await tx.post.update({…}); return { link, shareCount: updated.shareCount }; });`

Après :
```ts
const link = await this.prisma.trackingLink.create({ data: { /* inchangé */ } });
const shareCount = await this.prisma.post
  .update({ where: { id: postId }, data: { shareCount: { increment: 1 } }, select: { shareCount: true } })
  .then((row) => row.shareCount)
  .catch((error: unknown) => {
    enhancedLogger.warn('[PostService] partage enregistré, compteur non incrémenté', { postId, error });
    return post.shareCount;
  });
const created = { link, shareCount };
```
Le `catch` P2002 existant reste tel quel : l'index unique partiel (targetId, createdBy) fait échouer la création AVANT l'incrément.

2. `updatePost` (1084) et `republishStory` (1246) : garder la transaction et la rejouer avec l'aide existante.
```ts
import { withRetry } from './MessageMediaConsumptionService';
// avant : await this.prisma.$transaction(async (tx) => { … });
await withRetry(() => this.prisma.$transaction(async (tx) => { … }));
```
Dans `updatePost`, remettre `writtenMediaCaptions = []` et `writtenMediaAlts = []` en première ligne de la fonction rejouée, pour qu'un second passage ne garde rien du premier.

### Pourquoi cette solution

Le partage n'a pas besoin d'atomicité : un lien sans incrément est un compteur en retard d'un, alors qu'un rejet est un geste perdu. Les deux autres touchent plusieurs collections et gardent leur transaction. Écarté : rejouer aussi le partage, car deux écritures simples suffisent et coûtent moins.

### Témoin à écrire

`src/__tests__/integration/post-writes-under-views.test.ts`, sur un MongoDB en replica set : lancer en même temps le geste et 5 `post.updateMany({ viewCount: { increment: 1 } })`, dix fois ; attendre 10 succès pour partager, modifier et republier. Rouge avant : 0 succès sur 10 pour le partage.

### Risque et compatibilité

Faible. Si l'incrément échoue, `shareCount` retarde d'un. `withRetry` attend au plus environ 250 ms en tout sur trois essais.

**À coordonner avec** : `services/PostService.ts` est modifié par la PR #26450 (6 lignes) : fusionner après elle ou reprendre à la main. lot/social traite les compteurs de réactions, pas ces trois gestes.

---

## motifs-transverses-5 · Ouvrir la galerie d'une conversation, chercher une pièce jointe ou voir les médias partagés parcourt toutes les pièces jointes de la plateforme

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (0a625bbef90) · **Issue** : #26474

**Où** : `src/services/attachments/AttachmentService.ts:698`, `src/routes/attachments/metadata.ts:782`, `src/routes/attachments/search.ts:288`, `src/services/relations/sharedMedia.ts:348`, `src/services/relations/sharedMedia.ts:354`

**Vérifié dans le code** : La galerie et la recherche de pièces partent des messages du lecteur, puis relisent les candidates sous leur garde complète. 27 565 pièces : galerie 1 534 à 1 743 ms avant, 16 à 245 ms après ; recherche 1 564 à 1 879 ms avant, 153 à 221 ms après. Les médias partagés avec une personne (30 000 messages) : 29 585 documents rendus avant, 2 555 après.

### Preuve

`messageAttachment.findMany({ where: { message: { conversationId } }, orderBy: { createdAt } })` n'a aucun champ indexé à côté du filtre de relation. Index de `MessageAttachment` au schéma : messageId, uploadedBy, filePath, thumbnailPath, (processingState, createdAt) ; ni conversationId, ni createdAt.

Banc banc.cjs, 7 000 messages et 3 500 pièces jointes, mêmes lignes et même ordre vérifiés :
- galerie, 11 pièces : 951 ms, COLLSCAN, 7 000 documents ; après 16 ms, 44 documents ;
- galerie d'une conversation de 600 messages : 431 ms, 7 000 documents ; après 98 ms, 1 200 ;
- recherche sur 3 conversations : 236 ms, 7 000 documents ; après 12 ms, 132.

Clients : web `user-profile-together.tsx:175`, iOS `TogetherService.swift:109` et `ConversationSourceModel.swift:156`, Android `MediaApi.kt:55`.

### Effet

Le temps d'ouverture d'une galerie de 11 photos grandit avec le nombre total de pièces jointes de tous les utilisateurs. `sharedMedia` fait ce parcours deux fois par appel.

### Correctif

Lire d'abord les messages, puis les pièces par `messageId` (index existant).

`AttachmentService.getConversationAttachments`, avant :
```ts
const where: Prisma.MessageAttachmentWhereInput = {
  ...options.attachmentFilter,
  message: { ...options.messageFilter, conversationId: conversationId, ...carrierMessageStillServesWhere(options.now ?? new Date()) },
  ...differsOrUnset('encryptionMode', 'e2ee'),
};
```
après :
```ts
const carriers = await this.prisma.message.findMany({
  where: { ...options.messageFilter, conversationId, ...carrierMessageStillServesWhere(options.now ?? new Date()), attachments: { some: {} } },
  select: { id: true },
});
if (carriers.length === 0) return [];
const where: Prisma.MessageAttachmentWhereInput = {
  ...options.attachmentFilter,
  messageId: { in: carriers.map((carrier) => carrier.id) },
  ...differsOrUnset('encryptionMode', 'e2ee'),
};
```
Le reste (type, orderBy, take, skip) ne change pas.

`routes/attachments/search.ts` et `sharedMedia.ts` : même geste. Déplacer l'objet `message: {…}` dans un `prisma.message.findMany({ where: { …ce contenu, attachments: { some: {} } }, select: { id: true }, take: 20000 })`, puis filtrer par `messageId: { in: ids }`. Le `take` littéral est exigé dans `routes/` par `unbounded-findmany-guard.test.ts`. Trier ce relevé par `createdAt: 'desc'` pour qu'un plafond atteint garde le plus récent. Dans `sharedMedia`, un seul relevé sert aux deux lectures.

### Pourquoi cette solution

Le coût suit la conversation, pas la plateforme. Écarté pour ce lot : copier `conversationId` sur `MessageAttachment` avec un index (conversationId, createdAt). C'est la meilleure cible, une seule lecture même pour une très grosse conversation, mais elle demande une migration et un remplissage des anciennes lignes, soumis au porteur.

### Témoin à écrire

`src/__tests__/integration/gallery-cost.test.ts` : 2 conversations, 300 pièces dans l'autre. Profileur activé, la galerie rend les mêmes lignes et `docsExamined` reste sous 4 fois le nombre de messages de la conversation. Rouge avant : COLLSCAN et toutes les pièces lues.

### Risque et compatibilité

Pour un lecteur qui a des dizaines de milliers de messages à pièce jointe, la liste d'identifiants devient grosse : mesurer sur staging. Le filtre de plancher d'historique doit rester dans la lecture des messages.

### Correction apportée par la contre-vérification

Galerie d'une conversation : paginer les PORTEURS sur l'index de Message (conversationId, deletedAt, createdAt, _id) avec `attachments: { some: clause }`, un `take` de l'ordre de la page, puis charger leurs pièces, comme la décision #11510 (amendement du 2026-10-22). Recherche globale et médias partagés : ne pas passer par une liste d'identifiants ; dénormaliser conversationId sur MessageAttachment avec un index (conversationId, createdAt), l'alternative déjà écrite dans cette décision, migration et remplissage compris. Si une liste est inévitable : lots d'environ 200, ou `$in` natif par aggregateRaw (20 000 valeurs en 542 ms, mesuré).

---

## motifs-transverses-6 · Chaque message modifié, supprimé ou expiré parcourt toute la collection des notifications

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (af6e1c45383) · **Issue** : #26474

**Où** : `src/services/messaging/retractMessageNotifications.ts:85`, `src/services/messaging/retractMessageNotifications.ts:97`, `src/services/messaging/reproduceEditedMessageNotifications.ts:236`, `src/services/messaging/retractHiddenMessageNotifications.ts:59`, `src/services/conversations/obsoleteConversation.ts:107`

**Vérifié dans le code** : Une conversation supprimée retire ses notifications sans joindre celles des autres comptes : 2 080 documents lus en trop avant, 602 au plus après.

**Ce qui reste** : Jouer la migration d'index 2026-12-26-hot-read-indexes.mongodb.js.

### Preuve

`Notification.messageId` n'a pas d'index. Le schéma (lignes 2716 à 2738) déclare (userId, isRead, expiresAt), (userId, type, createdAt, id), (userId, createdAt, id), createdAt, type, (userId, isRead, createdAt). Les migrations du 2026-10-01 et du 2026-11-01 n'ajoutent rien sur ce champ. Le commentaire de obsoleteConversation.ts:96 dit pourtant « clé étrangère indexée ».

Banc : COLLSCAN, 3 500 documents lus par le `findMany`, puis encore 3 500 par le `deleteMany` ; avec l'index, 1 clé et 1 document.

### Effet

Chaque suppression de message lit deux fois toute la collection des notifications, une des plus grosses de la base, et une troisième façon à chaque modification. Le balayage des messages éphémères répète ce coût par destinataire.

### Correctif

1. `packages/shared/prisma/schema.prisma`, modèle Notification, après `@@index([type])` :
```prisma
  /// Retrait et réécriture des notifications d'un message modifié, supprimé ou expiré.
  @@index([messageId], map: "Notification_messageId_idx")
```
2. Copier `packages/shared/prisma/migrations/2026-12-26-hot-read-indexes.mongodb.js` sous un nom daté du jour, `…-notification-message-index.mongodb.js`, et remplacer `specs` par :
```js
const specs = [
  { collection: 'Notification', name: 'Notification_messageId_idx', key: { messageId: 1 } },
];
```
3. Jouer en DRY_RUN=1 puis pour de vrai sur staging. En production : feu vert du porteur, hors pic. Jamais `prisma db push` (#9035).
4. Corriger le commentaire de obsoleteConversation.ts. Pour ce site, lire d'abord les identifiants des messages, puis `messageId: { in: ids }`.

### Pourquoi cette solution

Un index petit, une écriture de plus par notification, contre un parcours complet par geste. Écarté : filtrer aussi par `userId`, car le retrait doit atteindre tous les destinataires, que l'appelant ne connaît pas.

### Témoin à écrire

Étendre le témoin des index déclarés, ou créer `src/__tests__/integration/notification-message-index.test.ts` : `explain` de `find({ messageId })` attend IXSCAN sur `Notification_messageId_idx`. Rouge avant : COLLSCAN.

### Risque et compatibilité

La construction de l'index charge la base quelques instants. Rien ne change pour les clients.

### Correction apportée par la contre-vérification

Garder les points 1 à 3. Pour obsoleteConversation, parcourir les messages par pages et supprimer par lots d'environ 200 identifiants, ou passer par une commande brute avec un `$in` natif. Corriger le commentaire « clé étrangère indexée » seulement quand l'index existe. schema.prisma est dans la PR #26450 : fusionner après elle.

**À coordonner avec** : `schema.prisma` est modifié par la PR #26450 (45 lignes ajoutées) : fusionner après elle.

---

## motifs-transverses-7 · Afficher une page de messages qui contient une mention parcourt tous les comptes

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (a74f7ac4e36) · **Issue** : #26474

**Où** : `src/services/MentionService.ts:192`, `src/services/MentionService.ts:721`, `src/services/MentionService.ts:765`, `src/routes/conversations/messages-list.ts:905`, `src/socketio/handlers/MessageHandler.ts:1346`

**Vérifié dans le code** : Les pseudos se cherchent sous une collation, par un index (services/mentions/userIdsByHandle.ts). 10 000 comptes : 130 mentions 2 019 à 2 056 ms avant, 3 à 4 ms après ; 11 à 20 ms sans l'index.

### Preuve

Les trois lectures font `OR: handles.map(u => ({ username: { equals: u, mode: 'insensitive' } }))`, qu'aucun index ne peut servir, malgré `username @unique`.

Mesures :
- recherche.cjs, 8 000 comptes, 3 mentions : 79 ms et 8 000 documents ; avec un index insensible à la casse, 15 ms et 6 documents ;
- insens.cjs, 10 003 comptes, 10 mentions : 243 ms et 10 003 documents ;


Le commentaire « mode insensitive ne fonctionne PAS avec in » est faux en 6.19.3 (vérifié), mais `in` insensible parcourt aussi toute la collection.

### Effet

Le coût s'ajoute à chaque page de messages contenant une mention validée, à chaque envoi avec mention, et il grandit avec le nombre d'inscrits.

### Correctif

1. Migration d'index, sur le modèle de `2026-12-26-hot-read-indexes.mongodb.js`. Prisma ne sait pas déclarer une collation : le dire en commentaire du modèle User. La migration modèle signale un index à collation, il faut donc adapter `servesEveryRead` à celui-ci.
```js
db.User.createIndex({ username: 1 }, { name: 'User_username_ci', collation: { locale: 'en', strength: 2 } });
```
2. Nouvelle fonction dans `src/services/mentions/userIdsByHandle.ts` :
```ts
export async function userIdsByHandle(prisma: Pick<PrismaClient, '$runCommandRaw'>, handles: readonly string[]): Promise<string[]> {
  if (handles.length === 0) return [];
  const raw = await prisma.$runCommandRaw({
    find: 'User',
    filter: { username: { $in: [...handles] } },
    projection: { _id: 1 },
    collation: { locale: 'en', strength: 2 },
    limit: handles.length,
    singleBatch: true,
  }) as { cursor: { firstBatch: { _id: { $oid: string } }[] } };
  return raw.cursor.firstBatch.map((row) => row._id.$oid);
}
```
`limit: handles.length` suppose qu'aucun pseudo n'existe en deux casses. Vérifier d'abord : `db.User.aggregate([{$group:{_id:{$toLower:'$username'},n:{$sum:1}}},{$match:{n:{$gt:1}}}])`. S'il en existe, doubler la limite.
3. Dans les trois lectures, remplacer `OR: handles.map(…)` par `id: { in: await userIdsByHandle(prisma, handles) }`, en gardant `isActive: true` ou `deletedAt: { isSet: false }` et le même `select`. `resolveUsernamesToIds` rend directement le résultat.


### Pourquoi cette solution

L'index porte la même règle que la requête (sans casse) et laisse le pseudo affiché intact. Écarté : une colonne `usernameLower`, qui demande un remplissage et une seconde vérité à tenir à jour.

### Témoin à écrire

`src/__tests__/integration/mention-lookup-cost.test.ts` : 500 comptes dont `Alice_B`, `userIdsByHandle(['alice_b'])` rend son identifiant et `explain` montre IXSCAN. Rouge avant : COLLSCAN de 500 documents.

### Risque et compatibilité

Sans l'index, la commande brute parcourt encore la collection mais rend le bon résultat : le code peut donc partir avant la migration.

### Correction apportée par la contre-vérification

Ajouter `batchSize: handles.length`. Un seul fichier d'aide et un seul endroit qui pose l'index. Témoin : plus de 101 noms demandés rendent tous leurs identifiants. Garder les filtres propres à chaque site (isActive, deletedAt) dans la seconde lecture par id.



---

## motifs-transverses-8 · Publier une story ou un post lit toutes les participations de la plateforme pour choisir les langues de traduction

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (def5f3d13d7) · **Issue** : #26474

**Où** : `src/services/PostService.ts:581`

**Vérifié dans le code** : services/PostService.ts : resolveAudienceTargetLanguages part des conversations de l'auteur (`conversationIdsWith`), bornées à 100.

### Preuve

`resolveAudienceTargetLanguages` fait `participant.findMany({ where: { conversation: { participants: { some: { userId: authorId } } }, userId: { not: authorId } }, take: 100 })`. Aucun champ indexé ne désigne les lignes : `userId: { not }` n'en écarte qu'une poignée.

Banc sur 900 participations seulement : 317 ms, COLLSCAN, 4 504 documents ; en lisant d'abord les participations de l'auteur : 17 ms, 16 documents, les mêmes 6 lignes.

### Effet

Chaque publication d'un auteur qui a moins de 100 contacts parcourt la collection entière, avec deux jointures par ligne, avant de lancer la traduction. Plus l'auteur est nouveau, plus c'est long, car le plafond de 100 n'est jamais atteint.

### Correctif

Avant :
```ts
const contacts = await this.prisma.participant.findMany({
  where: {
    conversation: { participants: { some: { userId: authorId } } },
    userId: { not: authorId },
  },
  include: { user: { select: { systemLanguage: true } } },
  take: 100,
});
```
Après :
```ts
const own = await this.prisma.participant.findMany({ where: { userId: authorId }, select: { conversationId: true } });
if (own.length === 0) return [];
const contacts = await this.prisma.participant.findMany({
  where: { conversationId: { in: own.map((row) => row.conversationId) }, userId: { not: authorId } },
  select: { user: { select: { systemLanguage: true } } },
  take: 100,
});
```
La ligne `return PostService.audienceLanguages(…)` ne change pas. Quand lot/lecture sera fusionné, remplacer la première lecture par `conversationIdsWith(this.prisma, { userId: authorId })`.

### Pourquoi cette solution

Deux lectures par index au lieu d'un parcours avec jointures, même résultat. Écarté : mettre la liste en cache, inutile à ce coût.

### Témoin à écrire

Dans la suite PostService : deux conversations de l'auteur, une troisième étrangère ; les langues rendues sont celles des deux premières, et le `where` de la seconde lecture porte `conversationId: { in: […] }`. Rouge avant : ce champ est absent du `where`.

### Risque et compatibilité

Les 100 lignes retenues peuvent ne plus être les mêmes pour un auteur très entouré : l'ordre n'était déjà pas défini.

**À coordonner avec** : `services/PostService.ts` est dans la PR #26450.

---

## motifs-transverses-9 · Le rattrapage des réactions et la liste des réactions d'une conversation parcourent toutes les réactions

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (c86c95505c7) · **Issue** : #26474

**Où** : `src/routes/conversations/messages-advanced-reads.ts:149`, `src/routes/conversations/messages-advanced-reads.ts:166`, `src/routes/sync/reactions.ts:142`

**Vérifié dans le code** : La liste part des messages de la conversation ; le rattrapage reçoit son index (updatedAt, _id) par la migration 2026-12-26-mention-and-reaction-indexes. 19 762 réactions : 1 666 à 1 925 ms avant, 13 à 208 ms après.

### Preuve

Banc, 2 334 réactions :
- `GET /conversations/:id/reactions` : 460 ms, 2 COLLSCAN, 9 336 documents pour 7 lignes ; après 19 ms, 36 documents. Le commentaire du code dit que le compte est « un aller-retour indexé » : c'est faux.
- `/sync`, réactions, quand rien n'a changé : 147 ms, 4 668 documents ; avec un index (updatedAt, id) : 17 ms, 0 document. Le schéma n'a que messageId, participantId, emoji et (participantId, createdAt).

Aucun appel client trouvé aujourd'hui : la première route est seulement déclarée dans les tables d'adresses iOS et Android, et le client iOS de `/sync` ne demande que les conversations. D'où « mineur ».

### Effet

Sans effet visible tant qu'aucun client n'appelle. Le jour où le rattrapage des réactions est branché, chaque reconnexion de chaque appareil parcourt toute la collection, même sans nouveauté.

### Correctif

1. `messages-advanced-reads.ts`, avant :
```ts
const reactionsWhere = {
  message: applyHistoryFloor({ conversationId: conversationId, deletedAt: null }, reactionsFloor)
};
```
après :
```ts
const reacted = await prisma.message.findMany({
  where: { ...applyHistoryFloor({ conversationId, deletedAt: null }, reactionsFloor), reactions: { some: {} } },
  select: { id: true },
  orderBy: { createdAt: 'desc' },
  take: 20000,
});
const reactionsWhere = { messageId: { in: reacted.map((message) => message.id) } };
```
Ne pas filtrer sur `reactionCount` : ce compteur dérive.
2. `schema.prisma`, modèle Reaction : `@@index([updatedAt, id], map: "Reaction_updatedAt_id_idx")`, et une ligne `{ collection: 'Reaction', name: 'Reaction_updatedAt_id_idx', key: { updatedAt: 1, _id: 1 } }` dans la migration du constat sur les notifications.

### Pourquoi cette solution

L'index suffit au rattrapage, qui trie déjà par (updatedAt, id). Écarté : retirer la route, car il faut d'abord mesurer son usage réel (rétrocompatibilité).

### Témoin à écrire

Suite de la route sur MongoDB réel, profileur activé : 2 conversations, les réactions de l'autre ne sont pas lues ; et `explain` du rattrapage attend IXSCAN. Rouges avant : COLLSCAN.

### Risque et compatibilité

Aucun pour les clients.

### Correction apportée par la contre-vérification

Garder l'index Reaction_updatedAt_id_idx. Pour la route par conversation, mesurer l'usage d'abord : à zéro, la déprécier. Sinon paginer les messages réagis (`reactions: { some: {} }`, une page de porteurs sur l'index de Message) et charger leurs réactions, au lieu d'une liste d'identifiants illimitée.

**À coordonner avec** : lot/social traite les compteurs de réactions, pas ces lectures. DEJA-TROUVE.md lignes 80 et 91 parlent d'autres défauts. `schema.prisma` est dans la PR #26450.

---

## motifs-transverses-10 · Une recherche de messages charge tous les membres de chaque conversation trouvée pour en garder cinq

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (f18214cf671) · **Issue** : #26474

**Où** : `src/services/search/globalMessageSearch.ts:295`

**Vérifié dans le code** : Les membres ne se lisent que pour les conversations qu'ils servent à nommer. Trois conversations, dont un salon de 4 000 membres : 9 720 documents et 320 Ko avant, 11 documents et 1 Ko par conversation après ; réponse identique sur 20 résultats.

### Preuve

`conversationCards` lit jusqu'à une page de conversations avec `participants: { take: TITLE_MEMBER_SAMPLE }`. Avec plusieurs parents, Prisma lit tous les membres puis coupe en mémoire.

Banc titres.cjs, 20 conversations dont une générale de 4 000 membres : 70 ms, 4 288 documents, 405 Ko transférés ; en ne lisant les membres que là où ils servent : 31 ms, 59 documents, 9 Ko.

Les membres ne servent qu'au nom d'une conversation sans titre et à l'avatar d'un tête-à-tête.

### Effet

Dès qu'un résultat tombe dans la conversation générale, dont tout le monde est membre, chaque recherche lit une ligne par inscrit.

### Correctif

Dans `conversationCards` : retirer `participants` du `select` de la première lecture, puis ajouter après elle :
```ts
const needing = conversations.filter((c) => c.type === 'direct' || !c.title || c.title.trim() === '');
const samples = new Map(await Promise.all(needing.map(async (c) => [
  c.id,
  await prisma.participant.findMany({
    where: { conversationId: c.id, isActive: true, userId: { not: userId } },
    select: {
      userId: true,
      displayName: true,
      avatar: true,
      user: { select: { id: true, username: true, displayName: true, firstName: true, lastName: true, avatar: true } },
    },
    take: TITLE_MEMBER_SAMPLE,
  }),
] as const)));
```
Puis remplacer `const others = conversation.participants ?? [];` par `const others = samples.get(conversation.id) ?? [];`.

### Pourquoi cette solution

Avec un seul parent, la limite part à MongoDB et l'index (conversationId, isActive) s'arrête à cinq. Le nombre de lectures reste borné par la page. Écarté : une agrégation brute, plus rapide mais hors des types Prisma.

### Témoin à écrire

Suite de globalMessageSearch : une conversation titrée ne déclenche aucune lecture de participants ; une conversation sans titre en déclenche une, avec `take`. Rouge avant : `participants` est dans le `select` de la liste.

### Risque et compatibilité

Aucun changement de forme. Plus de petites requêtes en parallèle : au plus une par conversation sans titre de la page.

---

## motifs-transverses-11 · Le tableau de bord personnel compte ses messages en parcourant ceux de toute la plateforme, et aucun client ne l'appelle

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (74e484aa99a) · **Issue** : #26481

**Où** : `src/routes/users/preferences.ts:195`, `src/routes/users/preferences.ts:211`, `src/routes/users/preferences.ts:253`, `src/routes/users/preferences.ts:283`, `src/routes/users/preferences.ts:297`, `src/routes/user-stats.ts:433`

**Vérifié dans le code** : Le tableau de bord personnel se lit depuis la personne : 699 à 978 ms avant, 34 à 74 ms après ; chronologie 414 à 482 ms avant, 36 à 45 ms après.

### Preuve

`message.count({ where: { sender: { userId }, deletedAt: null, createdAt: { gte } } })` : 193 ms et 2 880 documents ; en passant par les participations de la personne puis `senderId: { in }` : 25 ms et 24 documents. Les listes de conversations et de communautés de la même route sont sans champ de tête elles aussi (1 200 documents lus pour 5 lignes). `user-stats.ts:433` a la même forme.

Usage : la route `/users/me/dashboard-stats` est déclarée dans `UsersEndpoint.swift:95` et `ApiRoutesUsers.kt:43`, aucun appelant trouvé.

### Effet

Coût inutile aujourd'hui ; le premier écran qui branchera cette route sera lent.

### Correctif

1. Mesurer l'usage sur staging puis en production. À zéro usage, déprécier la route plutôt que l'optimiser.
2. Si elle reste, avant les comptes :
```ts
const own = await fastify.prisma.participant.findMany({ where: { userId }, select: { id: true, conversationId: true }, take: 5000 });
const senderId = { in: own.map((row) => row.id) };
```
puis remplacer `sender: { userId }` par `senderId`, et `participants: { some: { userId, isActive: true } }` par `id: { in: … }` avec les `conversationId` des participations actives.
3. Même remplacement dans `user-stats.ts:433`.

### Pourquoi cette solution

`Message.senderId` est indexé. Écarté : optimiser sans mesurer l'usage, puisque le meilleur gain est peut-être de retirer la route.

### Témoin à écrire

Suite de la route : le `where` du compte porte `senderId: { in }`. Rouge avant : il porte `sender`.

### Risque et compatibilité

Un retrait suit la règle de rétrocompatibilité : usage nul mesuré d'abord.

### Correction apportée par la contre-vérification

Traiter d'abord user-stats.ts:432 : lire une fois les participations de la personne, comme le reste de ce fichier le fait déjà (commentaire l.88-101), puis `senderId: { in }`, servi par l'index senderId. Mieux : une seule agrégation groupée par jour UTC au lieu de 30 comptages, avec des témoins qui gardent les mêmes clés de jour. Pour dashboard-stats, suivre le constat : mesurer l'usage, puis déprécier à zéro.
