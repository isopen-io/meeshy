# Fil, réactions, stories, compte

13 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## social-1 · Une réaction posée pendant qu'un autre écrivain touche le même post, commentaire ou message est rejetée (P2034, HTTP 500) alors que la ligne est déjà écrite ; le compteur peut rester faux.

**Gravité** : critique · **Effort** : M · **État au 2026-12-25** : corrigé (b7970508499) · **Issue** : #26455

**Où** : `src/services/PostReactionService.ts:189`, `src/services/PostReactionService.ts:244`, `src/services/PostReactionService.ts:431`, `src/services/CommentReactionService.ts:178`, `src/services/CommentReactionService.ts:225`, `src/services/CommentReactionService.ts:399`, `src/services/ReactionService.ts:266`, `src/services/ReactionService.ts:273`, `src/services/ReactionService.ts:399`, `src/services/ReactionService.ts:669`, `src/services/PostCommentService.ts:854`

**Vérifié dans le code** : services/gateway/src/services/reactions/reactionCounters.ts:92-120 : le compteur bouge par une seule commande atomique, sans transaction ni recomptage ; utilisé dans PostReactionService.ts:183 et 234, CommentReactionService.ts:172 et 215, ReactionService.ts:306 et 407, PostCommentService.ts:827 et 875.

**Ce qui reste** : Jouer le script 2026-12-25-reaction-counters-repair.mongodb.js pour réparer les compteurs déjà faux (accord du porteur en production).

### Preuve

Code : `postReaction.create(...)` (écriture validée), PUIS `await this.updatePostReactionSummary(postId)`, qui ouvre un `$transaction` { findUnique post ; groupBy de toutes les réactions ; post.update }. Aucun rejeu, alors que `withRetry` (P2034) existe dans MessageMediaConsumptionService et sert déjà à EngagementService et PostPointsRecorder.
Mesuré avec les services compilés de la passerelle sur MongoDB en replica set (base jetable) :
- posts, N likes simultanés : 2 => 1 rejet ; 20 => 19 rejets, likeCount 19/20 ou 6/20 selon le tour ; 60 => 59 rejets, likeCount 50 ou 51/60.
- 40 likes SUCCESSIFS, sans aucun like concurrent, pendant que le même post reçoit des vues (`viewCount: {increment: 1}`) : 3 vues/s => 1 rejet ; 10 vues/s => 5 rejets ; 30 vues/s => 10 rejets et likeCount 39/40.
- commentaires : 10 simultanés => 9 rejets, 10 lignes écrites, likeCount 7.
- messages : 6 simultanés => 5 rejets « P2034 Transaction failed due to a write conflict », 6 lignes, reactionCount 5.
Coût annexe : sur un post à 20 000 réactions, chaque réaction relit 20 104 clés et documents.
Réserve : machine partagée et chargée (charge 9 pour 4 coeurs). Le taux exact dépend de la latence ; le mécanisme n'en dépend pas.

### Effet

Un post populaire reçoit des vues en continu : une part des « j'aime » répond 500. Le client annule son like optimiste alors que la ligne existe. Le `catch` rend aussi le ticket quotidien, et ni crédit d'engagement, ni diffusion, ni notification ne partent. Si la personne réessaie, le service rend `unchanged: true` : l'auteur n'est donc jamais prévenu. Même effet dans un groupe où plusieurs membres réagissent au même message.

### Correctif

1) Créer `src/services/reactions/applyReactionDelta.ts` (testé sur base réelle, 50 ajouts simultanés puis 26 retraits) :
```ts
type ReactionTarget = { collection: 'Post' | 'PostComment' | 'Message'; id: string; emoji: string; delta: number };
const counter = (field: string, delta: number) => ({ $max: [0, { $add: [{ $ifNull: [`$${field}`, 0] }, delta] }] });
export async function applyReactionDelta(prisma: Pick<PrismaClient, '$runCommandRaw'>, { collection, id, emoji, delta }: ReactionTarget): Promise<void> {
  const field = { $literal: emoji };
  await prisma.$runCommandRaw({
    findAndModify: collection,
    query: { _id: { $oid: id } },
    fields: { _id: 1 },
    update: [{ $set: {
      reactionSummary: { $let: { vars: { s: { $ifNull: ['$reactionSummary', {}] } }, in: { $let: {
        vars: { n: { $add: [{ $ifNull: [{ $getField: { field, input: '$$s' } }, 0] }, delta] } },
        in: { $setField: { field, input: '$$s', value: { $cond: [{ $gt: ['$$n', 0] }, '$$n', '$$REMOVE'] } } } } } } },
      reactionCount: counter('reactionCount', delta),
      ...(collection === 'Message' ? {} : { likeCount: counter('likeCount', delta) }),
      updatedAt: '$$NOW',
    } }],
  } as unknown as Prisma.InputJsonObject);
}
```
Prendre `findAndModify` et non `update` : `update` rend ses erreurs dans `writeErrors` sans rejeter. Garder `updatedAt: '$$NOW'` : `routes/sync/reactions.ts` compte sur la réécriture de `Message.updatedAt`.
2) PostReactionService. Avant, l.189 : `await this.updatePostReactionSummary(postId);`. Après : `await applyReactionDelta(this.prisma, { collection: 'Post', id: postId, emoji: sanitized, delta: 1 });`. Avant, l.244 : le même appel. Après : `delta: -result.count`. La branche P2002 n'applique aucun delta.
3) Même chose dans CommentReactionService (l.178 et l.225, collection 'PostComment').
4) ReactionService.addReaction utilise `upsert`, qui ne dit pas s'il a créé. Le remplacer par `create` dans un try ; sur `code === 'P2002'`, relire la ligne et ne PAS appliquer de delta ; sinon delta +1. Dans removeReaction : `delta: -result.count`.
5) PostCommentService.syncCommentLikeCounters (groupBy puis update sans transaction : le dernier écrivain gagne) : même conversion dans likeComment et unlikeComment, puis un findUnique avec le même `select` pour la valeur rendue.
6) Supprimer les trois méthodes `update…ReactionSummary`.
7) Réparer une fois les compteurs déjà faux, dans une migration (testé) : `db.PostReaction.aggregate([{ $group: { _id: { p: '$postId', e: '$emoji' }, n: { $sum: 1 } } }, { $group: { _id: '$_id.p', pairs: { $push: { k: '$_id.e', v: '$n' } }, total: { $sum: '$n' } } }, { $project: { reactionSummary: { $arrayToObject: '$pairs' }, reactionCount: '$total', likeCount: '$total' } }, { $merge: { into: 'Post', on: '_id', whenMatched: 'merge', whenNotMatched: 'discard' } }])`. Ce pipeline ne corrige pas un post qui n'a plus aucune réaction mais dont le compteur est > 0.

### Pourquoi cette solution

Même banc, mêmes charges : delta atomique => 0 rejet et compteurs exacts partout (40/40 à 3, 11 et 31 vues/s ; 20/20 ; 60/60), et plus rapide (183 ms contre 378 ms pour 20 simultanés, 418 contre 1 283 ms pour 60). Une seule opération sur `_id`, au lieu d'une transaction qui relit toutes les réactions.
Alternatives mesurées et écartées : `withRetry(3)` autour de la transaction laisse 14 rejets sur 20 et 53 sur 60 ; un recomptage sans transaction avec relecture donne 0 rejet, mais 10 820 ms pour 60 simultanés.
Le commentaire du code justifie le recomptage par un « emoji fantôme » quand une réaction en remplaçait une autre. Depuis les multi-réactions, chaque ligne naît et meurt seule sous une clé unique : le delta est exact dès qu'on le tire du résultat réel de l'écriture.

### Témoin à écrire

Dans `src/__tests__/unit/services/PostReactionService.test.ts` : un double dont `$transaction` rejette `{ code: 'P2034' }` ; `addReaction` doit se résoudre et `$runCommandRaw` être appelé une fois avec un delta +1. Rouge aujourd'hui : addReaction rejette. Second témoin : `create` rejette P2002 => `$runCommandRaw` jamais appelé. Troisième : deleteMany rend `count: 0` => aucun delta. Répéter pour les commentaires et les messages.

### Risque et compatibilité

Le recomptage s'auto-réparait à la réaction suivante, pas le delta : garder le script de réparation. Toute suppression en masse de réactions (purge de compte, modération) qui comptait sur ce recomptage doit être cherchée avant la bascule. Les suites qui simulent `$transaction` ou `groupBy` sont à adapter. Aucun changement de contrat client.

**À coordonner avec** : PR #26450 touche PostService.ts (+6/-1), pas les services de réaction. Aucune issue trouvée dans la liste fournie.

---

## social-2 · Une étape de purge d'un compte supprimé qui échoue n'est jamais rejouée

**Gravité** : critique · **Effort** : M · **État au 2026-12-25** : à faire · **Issue** : #10021

**Où** : `src/services/MaintenanceService.ts:755`, `src/services/MaintenanceService.ts:854`, `src/services/purgeDeletedAccountMedia.ts`, `src/services/messaging/anonymizeDeletedAccountMessages.ts:174`, `src/services/messaging/anonymizeDeletedAccountMessages.ts:221`, `src/routes/account-deletion.ts:270`

Suivi par l'issue #10021. Rejouer la purge sur les comptes déjà supprimés touche des données de production : accord du porteur requis.

**Vérifié dans le code** : services/gateway/src/services/MaintenanceService.ts:857-890 : la passe ne choisit que les demandes CONFIRMED et écrit GRACE_PERIOD_EXPIRED avant la purge ; bestEffortDeletionStep (l.754) avale l'erreur et rend void ; le champ purgedAt n'existe pas.

### Preuve

`processAccountDeletionRequests` n'élit que `status: 'CONFIRMED'` et écrit `GRACE_PERIOD_EXPIRED` AVANT les étapes de purge. Chacune passe par `bestEffortDeletionStep`, qui avale l'erreur (`catch { logger.warn }`) et rend `void`. `anonymizeDeletedAccountMessages` range ses échecs dans `failedIds` mais ne rend que `{ anonymized }`.
Exécuté sur base réelle : passe 1 avec une panne transitoire simulée => statut GRACE_PERIOD_EXPIRED, username, e-mail, bio et favoris intacts. Passes 2, 3 et 4 sur base saine : « No account deletion requests to process », l'e-mail `victime190@example.com` et la bio sont toujours là.
Le commentaire du code (l.750) le reconnaît : « rejouer jusqu'au succès est #10021 ».

### Effet

Un déploiement ou une coupure de base pendant la passe nocturne suffit : la personne a reçu la promesse d'effacement, son compte est fermé, et une partie de l'effacement reste à faire. Seul un avertissement dans les journaux le dit.

### Correctif

1) schema.prisma, modèle AccountDeletionRequest : ajouter `purgedAt DateTime?` et `@@index([status, purgedAt])`.
2) `bestEffortDeletionStep` rend un booléen. Avant : `Promise<void>` avec `await step();`. Après : `Promise<boolean>` avec `await step(); return true;` et `return false;` dans le catch. Les méthodes `purge…OfExpiredAccount`, `purgeMessagesOfDeletedAccount`, `anonymizeIdentity…` et `deactivateCommunityMemberships…` rendent ce booléen.
3) `anonymizeDeletedAccountMessages` rend `{ anonymized, failed: <nombre d'échecs cumulés> }`. L'étape messages n'est réussie que si `failed === 0`, l'étape médias que si `complete === true`.
4) Extraire les étapes actuelles, dans le même ordre, vers `private async purgeExpiredAccount(req: { id: string; userId: string }): Promise<boolean>`. Si toutes rendent vrai, écrire `purgedAt: new Date()`. Sinon, réécrire le statut à l'identique pour faire avancer `updatedAt`.
5) Dans la passe, l'expiration ne fait plus que changer le statut et fermer le compte. Ajouter ensuite :
```ts
const toPurge = await this.prisma.accountDeletionRequest.findMany({
  where: { status: { in: ['GRACE_PERIOD_EXPIRED', 'COMPLETED'] }, ...unsetOrNull('purgedAt') },
  orderBy: { updatedAt: 'asc' },
  take: 50,
  select: { id: true, userId: true },
});
for (const req of toPurge) await this.purgeExpiredAccount(req);
```
`unsetOrNull` (`src/utils/prisma-unset`) est obligatoire : les lignes existantes n'ont pas le champ, et `purgedAt: null` seul ne les trouverait pas.
6) La route « supprimer maintenant » garde son appel immédiat ; en cas d'échec, `purgedAt` reste absent et la passe suivante reprend.

### Pourquoi cette solution

Le coût est une requête indexée par jour. Les étapes sont déjà écrites pour être rejouées (deleteMany et updateMany sur le même périmètre). Le premier passage répare aussi les échecs passés, ce qu'aucune autre solution ne fait sans script.
Écarté : laisser le statut CONFIRMED jusqu'à la fin de la purge, car le compte resterait connectable tant qu'une étape échoue ; un rejeu en mémoire (setTimeout), perdu au redémarrage, qui est précisément le cas à couvrir.

### Témoin à écrire

Dans la suite de MaintenanceService : la première étape rejette à la passe 1 et réussit à la passe 2 ; après deux passes, l'étape a été appelée deux fois et `purgedAt` est écrit une fois. Rouge aujourd'hui : la passe 2 n'élit rien. Second témoin : `failed: 1` sur les messages => `purgedAt` non écrit.

### Risque et compatibilité

Le premier passage rejoue la purge de TOUTES les anciennes demandes. Sur la production, c'est une purge de données : elle attend le feu vert du porteur et une sauvegarde vérifiée (règle du dépôt). Compter d'abord les lignes visées. Une demande CANCELLED n'est jamais élue ; vérifier en plus que `user.deletedAt` est posé avant d'agir, au cas où un compte aurait été réactivé.

**À coordonner avec** : Issue #10021 ouverte sur le même défaut. PR #26450 touche accountPurgeInventory.ts et schema.prisma : à fusionner avant.

---

## social-3 · La Flamme (série de jours) d'un compte créé avant la migration ne s'écrit jamais, car la garde exige `currentStreakDays: 0` d'un champ absent.

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (25a85c1aa37) · **Issue** : #26460

**Où** : `src/services/game/FlameService.ts:314`, `src/services/game/FlameService.ts:315`, `src/services/game/FlameService.ts:335`, `src/services/game/FlameService.ts:399`

**Vérifié dans le code** : services/gateway/src/services/game/FlameService.ts:313-314 : la garde ne compare les deux compteurs que s'ils sont supérieurs à 0, donc un champ absent ne bloque plus l'écriture.

### Preuve

`flameUnchanged` ajoute `{ currentStreakDays: row.currentStreakDays }` dès que la valeur lue est un nombre. Or Prisma lit 0 pour un champ requis `@default(0)` absent du document, alors que le filtre `where { currentStreakDays: 0 }` ne trouve pas un champ absent.
Mesuré : document brut sans le champ ; lecture Prisma `{currentStreakDays: 0, longestStreakDays: 0}` ; `count({ where: { id, currentStreakDays: 0 } })` => 0. `writeStreak` rend `null` après 4 essais, soit 8 opérations, à CHAQUE geste crédité.
Aucun fichier de `packages/shared/prisma/migrations` ni de `scripts/` n'écrit `currentStreakDays` (grep vide). Le commentaire d'`EngagementStreaks.ts:112` confirme que de tels comptes existent.
Après le correctif, sur la même base : 5 gestes simultanés => exactement 1 écriture, série 1 ; le lendemain, série 2.

### Effet

Pour un compte concerné, la série reste à 0 quoi qu'il fasse : ni palier, ni bonus de série, ni fidélité, ni notification de Flamme. En plus, 8 opérations inutiles par geste. Le nombre de comptes touchés n'est pas mesurable d'ici ; à lire en base avec `db.User.countDocuments({ currentStreakDays: { $exists: false } })`.

### Correctif

Dans `flameUnchanged`.
Avant :
```ts
...(typeof row.currentStreakDays === 'number' ? [{ currentStreakDays: row.currentStreakDays }] : []),
...(typeof row.longestStreakDays === 'number' ? [{ longestStreakDays: row.longestStreakDays }] : []),
```
Après :
```ts
...((row.currentStreakDays ?? 0) > 0 ? [{ currentStreakDays: row.currentStreakDays as number }] : []),
...((row.longestStreakDays ?? 0) > 0 ? [{ longestStreakDays: row.longestStreakDays as number }] : []),
```
Corriger le commentaire du dessus : une valeur 0 ne se garde pas, parce que Prisma rend 0 pour un champ absent.

### Pourquoi cette solution

Deux lignes, aucune migration, effet immédiat pour tous les comptes. La protection contre les courses demeure : tout écrivain de la série change aussi `lastStreakDate` ou `lastRelightDay`, qui restent gardés (vérifié avec 5 gestes simultanés : 1 seule écriture).
Écarté : une migration qui remplit les champs. Elle serait à rejouer si un compte était recréé sans eux, et c'est une écriture de production soumise à accord.

### Témoin à écrire

`src/services/game/__tests__/FlameService.test.ts` : le double `fakeGameDb` n'imite pas ce comportement. Ajouter un double où `findUnique` rend 0 alors que `updateMany` compare à la ligne brute SANS le champ ; `writeStreak` doit rendre une série de 1. Rouge aujourd'hui : il rend `null`.

### Risque et compatibilité

Faible. Des comptes dont la Flamme était bloquée vont commencer une série et recevoir les notifications correspondantes.

---

## social-4 · Le fil et les réels lisent et trient toute la collection Post à chaque page, faute d'index terminé par `_id`.

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (c4addbb48), actif après la migration d'index · **Issue** : #26461

**Où** : `src/services/PostFeedService.ts:172`, `src/services/PostFeedService.ts:707`, `../../packages/shared/prisma/schema.prisma:5169`

**Vérifié dans le code** : packages/shared/prisma/schema.prisma:5177 : index Post (type, createdAt, id), créé par la migration 2026-12-26-hot-read-indexes.mongodb.js.

**Ce qui reste** : Jouer la migration.

### Preuve

Le tri est `(createdAt desc, id desc)`, l'index `@@index([type, createdAt])`. Profil MongoDB, 20 000 posts et réels : première page du fil = 20 000 clés, 20 000 documents, étape SORT, pour rendre 21 lignes. Avec `{type: 1, createdAt: 1, _id: 1}` : 22 clés, 21 documents, pas de SORT.
Temps de cette requête sur machine calme : 490 ms contre 4 ms ; `getFeed` entier : 713 ms contre 144 ms. Page 2 : 20 000 documents contre 365. `getReels` : 4 000 documents et 194 ms contre 44 ms. Rejoué sous forte charge : 9 952 ms pour la seule requête Post, 11 s pour le fil ; avec l'index, elle sort de la liste des requêtes de plus de 1 000 documents.

### Effet

Le coût de CHAQUE ouverture du fil et de chaque défilement croît avec le nombre total de posts de la plate-forme, pas avec la page. Peu visible aujourd'hui si la collection est petite (taille en production non mesurée), bloquant à l'échelle visée.

### Correctif

1) schema.prisma, modèle Post. Avant : `@@index([type, createdAt])`. Après : `@@index([type, createdAt, id], map: "Post_type_createdAt_id_idx")`. L'ancien est un préfixe du nouveau, il devient inutile.
2) Migration `packages/shared/prisma/migrations/<date>-post-feed-index.mongodb.js`, copiée de `2026-10-09-post-repost-author-index.mongodb.js`, avec `{ collection: 'Post', name: 'Post_type_createdAt_id_idx', key: { type: 1, createdAt: 1, _id: 1 } }`. Une fois le nouvel index créé, supprimer `Post_type_createdAt_idx`, jamais avant.
3) Grouper dans la même migration les index des constats sur les commentaires (`PostComment {postId: 1, likeCount: -1}`) et sur les liens de suivi.

### Pourquoi cette solution

Près de 1 000 fois moins de documents lus par page, sans toucher au code de lecture. Écarté : retirer `id` du tri, qui casserait la pagination entre deux posts de même date. Précédents dans le schéma : `User_role_id_idx`, et Notification `[userId, createdAt desc, id desc]`.

### Témoin à écrire

Copier `src/__tests__/unit/migrations/repost-author-index-migration.test.ts` : l'index est créé avec la clé `['type','createdAt','_id']` dans cet ordre, il est rejouable sans effet, et l'ancien n'est supprimé qu'après la création. Rouge : le fichier n'existe pas.

### Risque et compatibilité

Construction d'index sur une collection vivante : à lancer en heure creuse, staging d'abord. Aucun effet sur les clients.

**À coordonner avec** : PR #26450 modifie schema.prisma (conflit possible, simple). Sinon aucun.

---

## social-5 · L'aperçu de 3 commentaires par post charge tous les commentaires de tous les posts de la page.

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : en partie corrigé (113ad30714b) · **Issue** : #26460

**Où** : `src/services/posts/postIncludes.ts:182`, `src/services/posts/postIncludes.ts:445`, `src/services/PostFeedService.ts:172`, `src/services/PostFeedService.ts:435`, `src/services/PostFeedService.ts:707`, `src/services/PostFeedService.ts:924`, `src/services/PostFeedService.ts:985`, `src/services/posts/communityFeed.ts:94`, `src/services/posts/storyHighlights.ts:120`, `src/routes/posts/hashtag.ts:145`, `src/routes/posts/nearby.ts:241`, `src/services/search/globalPostSearch.ts:97`

**Vérifié dans le code** : services/gateway/src/services/posts/topComments.ts:14-60 choisit 3 commentaires par post dans la base ; utilisé par PostFeedService.ts:158, 683, 900 et 961, communityFeed.ts:95 et storyHighlights.ts:121.

**Ce qui reste** : Quatre lectures de liste chargent encore tous les commentaires : routes/posts/hashtag.ts:145, routes/posts/nearby.ts:241 et 274, services/search/globalPostSearch.ts:97-98 ; jouer aussi la migration d'index.

### Preuve

`commentsPreviewInclude` porte `take: 3`, mais avec plusieurs parents le connecteur MongoDB de Prisma 6.19 lit tous les enfants puis coupe dans la mémoire du moteur.
Profil d'une page de 20 posts dont un a 5 000 commentaires : l'agrégation PostComment rend 101 puis 4 899 lignes, soit 5 000 documents et 6,58 Mo transférés pour garder 3 commentaires par post, et 118 à 146 ms de CPU dans Node.
La recherche globale demande le même `select` avec `take: 200` (TRANSLATION_SCAN_SIZE), donc les commentaires de 200 posts.

### Effet

Un seul post très commenté dans la page ralentit le fil de tous ceux qui le voient et occupe le processus Node. Plusieurs lecteurs simultanés multiplient ces 6,6 Mo.

### Correctif

1) Dans `postIncludes.ts`, exporter `postListSelect` = `postInclude` SANS la ligne `comments: commentsPreviewInclude`. Garder `postInclude` pour la lecture d'UN post (là, Prisma pousse bien la limite).
2) Créer `src/services/posts/withTopComments.ts` :
```ts
export async function withTopComments<T extends { id: string }>(prisma: Pick<PrismaClient, 'post' | 'postComment'>, posts: readonly T[]) {
  if (posts.length === 0) return [];
  const rows = (await prisma.post.aggregateRaw({ pipeline: [
    { $match: { _id: { $in: posts.map((p) => ({ $oid: p.id })) } } },
    { $lookup: { from: 'PostComment', localField: '_id', foreignField: 'postId', as: 'top', pipeline: [
      { $match: { deletedAt: { $exists: false }, parentId: null } },
      { $sort: { likeCount: -1 } }, { $limit: 3 }, { $project: { _id: 1 } },
    ] } },
    { $project: { top: '$top._id' } },
  ] })) as unknown as { _id: { $oid: string }; top: { $oid: string }[] }[];
  const idsByPost = new Map(rows.map((r) => [r._id.$oid, r.top.map((c) => c.$oid)]));
  const comments = await prisma.postComment.findMany({ where: { id: { in: [...idsByPost.values()].flat() } }, select: commentsPreviewInclude.select });
  const byId = new Map(comments.map((c) => [c.id, c]));
  return posts.map((p) => ({ ...p, comments: (idsByPost.get(p.id) ?? []).flatMap((id) => byId.get(id) ?? []) }));
}
```
`parentId: null` en requête native couvre null ET absent, comme le OR actuel.
3) Sur chaque site listé : `select: postInclude` devient `select: postListSelect`, puis `withTopComments(this.prisma, posts)` après la découpe de page.
4) Index `@@index([postId, likeCount(sort: Desc)])` sur PostComment, dans la migration du constat précédent.
5) Commencer par `getFeed` et `getReels` seuls, puis étendre.

### Pourquoi cette solution

Mesuré pour la sélection des identifiants sur la même page : 24 clés, 3 documents, 986 octets, 4 ms avec l'index (32 ms sans), au lieu de 5 000 documents et 6,58 Mo. Deux requêtes fixes par page. Écarté : une requête par post (18 opérations, 17 ms mesurés), juste mais proportionnelle à la page.

### Témoin à écrire

Nouveau `src/services/posts/__tests__/withTopComments.test.ts` : ordre des 3 identifiants conservé, post sans commentaire => `[]`, page vide => aucune requête. Et dans la suite de PostFeedService : le `select` passé à `post.findMany` ne contient plus `comments` ; rouge aujourd'hui.

### Risque et compatibilité

La forme servie doit rester identique (`comments` toujours présent, jamais absent). Conflit possible avec la PR #26450. Attention à tout site qui lit `post.comments` avant l'appel au nouveau helper.

**À coordonner avec** : PR #26450 touche postIncludes.ts (+2) et schema.prisma. Issue : aucune.

---

## social-6 · Chaque lien d'un message, post ou commentaire et chaque clic public balaient des tables entières : TrackingLink, TrackingLinkClick et AffiliateRelation n'ont pas les index de leurs requêtes.

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (c4addbb48), actif après la migration d'index · **Issue** : #26461

**Où** : `src/services/TrackingLinkService.ts:321`, `src/services/TrackingLinkService.ts:479`, `src/services/TrackingLinkService.ts:518`, `src/services/TrackingLinkService.ts:597`, `src/services/TrackingLinkService.ts:613`, `src/services/TrackingLinkService.ts:778`, `src/services/TrackingLinkService.ts:856`, `src/services/AffiliateTrackingService.ts:114`, `../../packages/shared/prisma/schema.prisma:2953`, `../../packages/shared/prisma/schema.prisma:3017`, `../../packages/shared/prisma/schema.prisma:3104`

**Vérifié dans le code** : packages/shared/prisma/schema.prisma:3061-3062 (TrackingLink), 3156 (TrackingLinkClick) et 2967 (AffiliateRelation par parrain) : les index existent, avec leur migration 2026-12-26-hot-read-indexes.mongodb.js.

**Ce qui reste** : La recherche d'une relation par jeton et filleul (AffiliateTrackingService.ts:114) n'a toujours pas d'index, les listes de liens (TrackingLinkService.ts:598 et 614) restent sans borne, et la migration est à jouer.

### Preuve

Les trois modèles ne déclarent aucun `@@index`. Seuls existent `token @unique` et l'index partiel `(targetId, createdBy)` posé par la migration 2026-06-14.
Mesuré avec 20 000 liens et 50 000 clics :
- lien absent cherché par URL : COLLSCAN 20 000 documents, 132 ms ;
- message avec 5 URL nouvelles : 100 015 documents (la recherche est dans une boucle, l.778 et l.856) ;
- un clic : 50 006 documents ;
- liste des liens d'une personne : 20 000 documents et tri en mémoire ;
- statistiques d'un lien : 50 003 documents.
Avec les index : 0, 5, 108, 100 et 105 documents.

### Effet

L'envoi d'un message contenant un lien ralentit avec le nombre de liens jamais créés. Le coût d'un clic grandit de la même façon avec le nombre total de clics déjà enregistrés.

### Correctif

schema.prisma :
- TrackingLink : `@@index([conversationId, originalUrl])` et `@@index([createdBy, originalUrl])` ;
- TrackingLinkClick : `@@index([trackingLinkId, clickedAt])` ;
- AffiliateRelation : `@@index([affiliateUserId, createdAt])` ; l'index `(affiliateTokenId, referredUserId)` vient avec le constat sur le parrainage.
Migration `.mongodb.js` sur le modèle de `2026-10-09-post-repost-author-index.mongodb.js` (`specs` à plusieurs lignes), noms Prisma par défaut.
Puis, dans `getUserTrackingLinks` et `getConversationTrackingLinks` (l.597, l.613), aujourd'hui sans borne : ajouter `take`, après avoir vérifié leurs appelants.

### Pourquoi cette solution

Un seul fichier de migration supprime cinq balayages, sans toucher à la logique. De 100 015 à 5 documents lus pour un message à 5 liens. Écarté : un cache des URL en mémoire, faux dès qu'il y a deux passerelles et à invalider à la désactivation d'un lien.

### Témoin à écrire

Test de migration copié de `repost-author-index-migration.test.ts` : les index attendus existent, dans l'ordre exact des clés, et un second passage ne change rien. Rouge : le fichier n'existe pas.

### Risque et compatibilité

Écritures très légèrement plus chères. Conflit simple possible sur schema.prisma avec la PR #26450.

**À coordonner avec** : PR #26450 (schema.prisma seulement). Issue : aucune.

---

## social-7 · Le plateau de stories, sa synchronisation et ses suppressions relisent tout l'historique des stories, qui n'est jamais purgé.

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (0b8ae7fce6e) · **Issue** : #26460

**Où** : `src/services/PostFeedService.ts:243`, `src/services/PostFeedService.ts:306`, `src/services/posts/ephemeralPosts.ts:48`, `src/services/posts/ephemeralPosts.ts:74`

**Vérifié dans le code** : services/gateway/src/services/posts/storyTrayWindow.ts:36-53, appelé par PostFeedService.ts:279 : le plateau et les disparitions partent de l'index sur l'échéance ; 20 008 documents lus deviennent 68 selon la mesure du commit.

### Preuve

`SWEPT_POST_TYPES = ['STATUS']` : les stories expirées restent en base pour toujours. Le filtre de `getStories` est un OR sur `expiresAt`, sans borne sur `createdAt`.
Mesuré avec 20 000 stories dont 30 actives : 20 000 documents lus par appel, 40 000 pour la synchronisation, 282 à 343 ms. L'index du constat sur le fil ne suffit pas seul. Avec `createdAt > maintenant - 8 jours` et cet index : 126 clés et 52 ms pour le plateau, 66 clés et 51 ms pour la synchronisation.

### Effet

Cet appel part à chaque ouverture de l'application et à chaque synchronisation. Son coût augmente chaque jour, même à nombre d'utilisateurs constant.

### Correctif

1) Dans `ephemeralPosts.ts` : `export const STORY_TRAY_LOOKBACK_MS = EPHEMERAL_AUTHOR_ARCHIVE_MS + 24 * 60 * 60 * 1000;` (8 jours : 7 jours d'archive de l'auteur après l'échéance, plus la durée de vie de 20 h, arrondie au-dessus).
2) Dans `getStories`, APRÈS le `return` du mode `archiveOfAuthor` (qui doit garder tout l'historique), ajouter au `where` : `createdAt: { gt: new Date(now.getTime() - STORY_TRAY_LOOKBACK_MS) }`, en plus du `AND` existant.
3) Même borne dans la requête des suppressions (tombstones), sur `createdAt`.
4) AVANT de livrer, compter : `db.Post.countDocuments({ type: 'STORY', expiresAt: null, deletedAt: { $exists: false }, createdAt: { $lt: <il y a 8 jours> } })`. Si ce n'est pas 0, ces stories sans échéance s'affichent aujourd'hui en permanence : demander au porteur avant de les faire disparaître.

### Pourquoi cette solution

Environ 160 fois moins de lectures pour le plateau et 5 à 6 fois moins de temps, avec une borne déduite de règles déjà écrites. Écarté : purger les vieilles stories, car le produit les conserve (« Mes stories ») ; un index sur `updatedAt`, réécrit à chaque vue.

### Témoin à écrire

Suite de PostFeedService : le `where` du plateau et celui de la synchronisation contiennent une borne `createdAt.gt` à 8 jours, et celui de `archiveOfAuthor` n'en contient PAS. Rouge aujourd'hui sur les deux premiers.

### Risque et compatibilité

Une republication recrée `createdAt`, donc rien ne se perd de ce côté. Le seul risque est la story ancienne sans `expiresAt`, d'où le comptage préalable.

---

## social-8 · « Qui m'a bloqué ? » balaie toute la table User à chaque fil et chaque présence : l'index prévu pour cette question n'est jamais utilisé.

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : en partie corrigé (ad390703fd9) · **Issue** : #26459

**Où** : `src/utils/blocking.ts:153`, `../../packages/shared/prisma/schema.prisma:685`, `src/socketio/separatedRooms.ts:272`, `src/services/calls/callHistoryList.ts:47`, `src/services/notifications/contact-joined.ts:237`, `src/services/notifications/contact-recently-active.ts:149`, `src/routes/directory/people.ts:198`, `src/routes/users/preferences.ts:691`

**Vérifié dans le code** : services/gateway/src/utils/blocking.ts:153-184 : findBlockerIds passe par findRaw, donc par l'index, et getBlockRelatedUserIds s'en sert (même correctif rejoué dans bf27ac699c7).

**Ce qui reste** : services/gateway/src/socketio/separatedRooms.ts:272 pose encore la même question avec hasSome, forme qui ne se sert pas de l'index (réponse gardée 5 s en cache).

### Preuve

`where: { blockedUserIds: { has: userId } }` est traduit par Prisma en `$expr`, forme qui ne peut pas se servir d'un index multiclé. Le schéma affirme pourtant que l'index évite un COLLSCAN, et le commentaire de `getBlockRelatedUserIds` que « the cost is bounded by the block relation itself ».
Profil de chaque fil mesuré : `User aggregate | COLLSCAN | docs 20303 ret 3`. Seule : 16 à 22 ms pour 20 300 comptes.
Même question avec `findRaw` : IXSCAN, 3 clés, 3 documents, 1 à 3 ms, mêmes identifiants rendus.

### Effet

Coût proportionnel au nombre de comptes, payé à chaque page du fil, à chaque transition de présence et sur environ 28 sites d'appel. À 100 000 comptes, la cible du projet, chaque appel lirait 100 000 documents (projection linéaire, non mesurée).

### Correctif

Dans `getBlockRelatedUserIds`.
Avant :
```ts
prisma.user.findMany({ where: { blockedUserIds: { has: userId } }, select: { id: true } }),
```
Après :
```ts
findBlockerIds(prisma, userId),
```
et, dans le même fichier :
```ts
export async function findBlockerIds(prisma: Pick<PrismaClient, 'user'>, userId: string): Promise<string[]> {
  const rows = (await prisma.user.findRaw({
    filter: { blockedUserIds: { $oid: userId } },
    options: { projection: { _id: 1 } },
  })) as unknown as { _id: { $oid: string } }[];
  return rows.map((row) => row._id.$oid);
}
```
Remplacer ensuite `for (const row of blockers) related.add(row.id)` par `for (const id of blockers) related.add(id)`. Laisser une erreur se propager comme aujourd'hui (ne pas la transformer en liste vide : ce serait ouvrir le blocage). Convertir les autres sites `has` / `hasSome` dans un second lot, un par un.

### Pourquoi cette solution

L'index existe déjà et coûte à chaque écriture sans jamais servir : aucune migration, un seul point à changer pour les 28 sites. Écarté : une table de blocages dédiée, plus propre mais à migrer.

### Témoin à écrire

Suite de `blocking` : `getBlockRelatedUserIds` appelle `user.findRaw` avec `{ blockedUserIds: { $oid } }` et jamais `user.findMany` avec `has` ; union des deux sens inchangée. Rouge aujourd'hui.

### Risque et compatibilité

De nombreux doubles de test simulent `user.findMany` : ajouter `findRaw: jest.fn().mockResolvedValue([])` aux fabriques communes. Un identifiant qui n'est pas un ObjectId de 24 caractères fait échouer la requête native : vérifier les appelants anonymes.

---

## social-9 · L'export RGPD des messages est coupé à 10 000 sans le dire, et aucun paramètre ne permet d'obtenir le reste.

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : en partie corrigé (f17643aa5d8) · **Issue** : #26460

**Où** : `src/routes/me/export-sections.ts:306`, `src/routes/me/export-sections.ts:388`, `src/routes/me/export.ts:506`, `src/routes/me/export.ts:715`, `src/routes/me/export.ts:718`

**Vérifié dans le code** : services/gateway/src/routes/me/export-sections.ts:374-412 : la section messages suit offset, compte le vrai total et annonce la suite ; les champs messagesHasMore et messagesNextOffset sont déclarés dans export.ts:508-509.

**Ce qui reste** : La section contacts (export.ts:727) reste à découper en pages ; iOS et le web doivent aussi lire les pages suivantes.

### Preuve

`exportMessages(prisma, participantIds, keyring)` ne reçoit pas la page, et se termine par `take: MESSAGES_LIMIT` (10 000). La route écrit `messagesCount = messages.length`. Le schéma déclare un `…HasMore` pour posts, stories, commentaires, réactions, médias, sessions, événements et appels, mais pas pour les messages ; sa description dit pourtant que « each section reports its own `<type>Count` (total matching) and `<type>HasMore` ».
Mesuré : compte de 12 000 messages => 10 000 rendus, messagesCount 10 000, les 2 000 plus anciens inaccessibles.
Même route : la section contacts n'est pas encore découpée en pages.

### Effet

Une personne active depuis longtemps reçoit une archive incomplète présentée comme complète : le droit d'accès et la portabilité (RGPD, art. 15 et 20) ne sont pas honorés, et rien ne permet de s'en rendre compte.

### Correctif

1) `exportMessages(prisma, participantIds, keyring, page: ExportPage)` :
```ts
const where = { senderId: { in: [...participantIds] }, ...unsetOrNull('deletedAt') };
const [rows, total] = await Promise.all([
  prisma.message.findMany({ where, select: { /* inchangé */ }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: page.offset, take: MESSAGES_LIMIT }),
  prisma.message.count({ where }),
]);
return { items: revealAtRestRowsForWire(rows, keyring), total, nextOffset: page.offset + rows.length < total ? page.offset + rows.length : null };
```
(ajouter `await` si `revealAtRestRowsForWire` est asynchrone.)
2) Route : `messages = items` ; `messagesCount = total` ; ajouter `messagesHasMore` (booléen) et `messagesNextOffset` (entier, nullable), dans la réponse ET dans le schéma déclaré vers la l.506 : un champ non déclaré est retiré à la sérialisation.
3) Documenter que la section messages avance par `messagesNextOffset` et non par `offset += limit` (sa page fait 10 000).
4) Régénérer le manifeste des routes si le cliquet le demande.
5) Ouvrir une issue client : iOS et le web téléchargent une seule page.
6) Contacts : lot séparé, borner par `page` avec un total.

### Pourquoi cette solution

Ajout pur : un ancien client reçoit les mêmes 10 000 premiers messages et ignore les nouveaux champs. `messagesCount` devient le total réel, comme dans les autres sections. Écarté : relever la limite, ce qui charge tout en mémoire (déjà 4,36 Mo de JSON et 166 ms de CPU pour 10 000 messages) sans supprimer la coupure.

### Témoin à écrire

`src/__tests__/unit/routes/me/export.test.ts` : `count` rend 12 000 et `findMany` 10 000 lignes => `messagesCount` 12 000, `messagesHasMore` vrai, `messagesNextOffset` 10 000 ; puis avec `offset=10000`, `findMany` reçoit `skip: 10000`. Rouge aujourd'hui sur les trois.

### Risque et compatibilité

Un écran qui afficherait `messagesCount` comme « nombre de messages dans ce fichier » montrera le total : le dire dans l'issue client. Un grand `skip` reste coûteux ; acceptable pour un export rare.

---

## social-10 · Deux suppressions simultanées du même commentaire décomptent deux fois : le nombre de commentaires du post peut devenir négatif.

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (9620fa71e84) · **Issue** : #26460

**Où** : `src/services/PostCommentService.ts:604`

**Vérifié dans le code** : services/gateway/src/services/PostCommentService.ts:742-751 puis 656-675 : l'écriture ne vise que les commentaires encore vivants, et le post est décompté du nombre réellement retiré (complété par fe18e5be880).

**Ce qui reste** : Jouer le script 2026-12-25-comment-counts-repair.mongodb.js pour les compteurs déjà faux.

### Preuve

`deleteComment` lit le commentaire avec `deletedAt: NOT_DELETED`, puis écrit `updateMany({ where: { id: { in: deletedCommentIds } }, data: { deletedAt } })` SANS re-vérifier `deletedAt`, puis fait `commentCount: { decrement: 1 + descendantIds.length }` et `replyCount: { decrement: 1 }` quoi qu'il arrive.
Mesuré : post à 2 commentaires, 3 suppressions simultanées du même commentaire => 3 succès, `commentCount` = -1 alors qu'il reste 1 commentaire visible.
Appelants : routes/posts/comments.ts (l.860 et l.869) et routes/admin/moderation-acts.ts (l.109).

### Effet

Double appui, nouvel essai réseau, ou auteur et modérateur au même moment : le compteur affiché est faux, durablement, car rien ne le recalcule.

### Correctif

Garder le parcours des réponses tel quel, puis remplacer l'écriture.
Avant :
```ts
await this.prisma.postComment.updateMany({ where: { id: { in: deletedCommentIds } }, data: { deletedAt } });
```
Après :
```ts
const claimed = await this.prisma.postComment.updateMany({ where: { id: commentId, deletedAt: NOT_DELETED }, data: { deletedAt } });
if (claimed.count === 0) return null;
const replies = descendantIds.length === 0
  ? { count: 0 }
  : await this.prisma.postComment.updateMany({ where: { id: { in: descendantIds }, deletedAt: NOT_DELETED }, data: { deletedAt } });
```
et plus bas : `data: { commentCount: { decrement: 1 + replies.count } }` au lieu de `1 + descendantIds.length`. Le décompte de `replyCount` du parent reste tel quel : seul le gagnant l'atteint. `return null` est déjà la réponse de la méthode pour un commentaire introuvable.

### Pourquoi cette solution

Une écriture de plus seulement quand il y a des réponses, et aucune transaction. J'ai vérifié qu'un `updateMany` conditionnel de Prisma n'élit qu'un gagnant : 20 concurrents x 10 tours, et 12 x 60 tours avec 1, 2 et 4 clients Prisma => toujours un seul `count: 1`. Écarté : une transaction, qui rejetterait en P2034 dès qu'une vue incrémente le même post (voir le premier constat).

### Témoin à écrire

Suite de PostCommentService : `updateMany` rend `{ count: 0 }` pour la cible => `deleteComment` rend `null` et `post.update` n'est pas appelé. Rouge aujourd'hui. Second témoin : 3 réponses dont 1 déjà retirée (`count: 2`) => décrément de 3.

### Risque et compatibilité

Le perdant d'une course reçoit la réponse « introuvable » de la route au lieu d'un succès : vérifier que le client traite ce cas comme un retrait réussi, sinon il remettrait le commentaire à l'écran.

---

## social-11 · Le même filleul peut être compté plusieurs fois : convertir une invitation lit puis crée, sans contrainte d'unicité.

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26460

**Où** : `src/services/AffiliateTrackingService.ts:114`, `src/services/AffiliateTrackingService.ts:180`, `src/routes/auth/register.ts:147`, `src/routes/affiliate.ts:761`, `../../packages/shared/prisma/schema.prisma:2953`

**Vérifié dans le code** : services/gateway/src/services/AffiliateTrackingService.ts:114 et 174 : lecture puis création, sans gestion du doublon ; packages/shared/prisma/schema.prisma:2954-2968 : aucune contrainte d'unicité sur AffiliateRelation.

### Preuve

`convertAffiliateVisit` fait `affiliateRelation.findFirst`, puis réserve une place, puis `affiliateRelation.create`. Le modèle AffiliateRelation n'a ni `@@unique` ni `@@index`.
Mesuré sur un jeton sans limite, 3 conversions simultanées du même filleul : 3 succès, `currentUses` = 3, 3 relations pour ce seul filleul. La limite `maxUses`, elle, tient (jeton à 1 place : 1 succès, 2 refus).
Deux chemins appellent la fonction pour la même inscription : register.ts et la route d'affiliation.

### Effet

Le parrain voit un nombre de filleuls trop grand. Sur un jeton limité, une place est perdue. Il faut deux appels presque simultanés, d'où la gravité mineure.

### Correctif

1) Migration : lister les doublons `(affiliateTokenId, referredUserId)`, garder la plus ancienne ligne, puis créer l'index unique. En production, la suppression de doublons attend l'accord du porteur.
2) schema.prisma : `@@unique([affiliateTokenId, referredUserId])`.
3) Entourer `affiliateRelation.create` d'un try/catch : sur `code === 'P2002'`, rendre la place (`affiliateToken.updateMany({ where: { id: affiliateToken.id, currentUses: { gt: 0 } }, data: { currentUses: { decrement: 1 } } })`), relire la relation existante et rendre `{ success: true, data: { id, status } }`, comme la branche `existingRelation`. Ne déclencher ni l'annonce ni le crédit dans ce cas.
4) Livrer le code (3) avant l'index (1) : sans l'index, le catch ne sert simplement jamais.

### Pourquoi cette solution

C'est la base qui tranche, comme pour les favoris et les réactions du même domaine (P2002 déjà géré). L'index sert aussi le `findFirst` de la l.114, qui balaie aujourd'hui la table. Écarté : un verrou Redis, plus fragile et à maintenir.

### Témoin à écrire

Suite d'AffiliateTrackingService : `create` rejette P2002 => résultat `success: true` avec la relation existante, `currentUses` décrémenté, `onReferralJoined` jamais appelé. Rouge aujourd'hui : la fonction rend une erreur.

### Risque et compatibilité

L'index unique échoue s'il reste des doublons : la migration doit s'arrêter en les listant.

**À coordonner avec** : PR #26450 (schema.prisma seulement).

---

## social-12 · Chaque réaction diffusée relit toutes les lignes de réaction du contenu pour n'en sortir qu'un nombre.

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : en partie corrigé (350ce0a5f9f) · **Issue** : #26455

**Où** : `src/services/PostReactionService.ts:295`, `src/services/PostReactionService.ts:337`, `src/services/PostReactionService.ts:409`, `src/services/CommentReactionService.ts:233`, `src/services/CommentReactionService.ts:295`

**Vérifié dans le code** : services/gateway/src/services/PostReactionService.ts:297 et 329 : les totaux d'un post viennent d'un groupBy et d'un count, plus de lecture de toutes les lignes.

**Ce qui reste** : Pour un commentaire, chaque diffusion lit encore toutes les lignes de l'emoji, réduites à userId (CommentReactionService.ts:300), car la réponse sert la liste userIds.

### Preuve

`getEmojiAggregation` : `const reactions = await this.prisma.postReaction.findMany({ where: { postId, emoji: sanitized } }); return { emoji, count: reactions.length }`. Sans `select` ni borne. Appelée par `createUpdateEvent` à chaque diffusion socket.
Mesuré sur un post à 20 000 réactions : 6 766 documents, 832 Ko, 87 ms dont 65 ms de CPU Node. `getPostReactions` (demande de synchronisation) : 2,47 Mo, 356 ms dont 257 ms de CPU, pour des totaux par emoji. Un `groupBy` équivalent : 394 octets et 2 ms de CPU.

### Effet

La boucle d'événements est occupée 65 ms à chaque réaction sur un contenu viral, pour tous les utilisateurs du processus. Sans effet sensible sur un post à quelques dizaines de réactions, d'où la gravité mineure.

### Correctif

PostReactionService.getEmojiAggregation.
Avant : le `findMany` ci-dessus puis `reactions.length`.
Après :
```ts
const count = await this.prisma.postReaction.count({ where: { postId, emoji: sanitized } });
return { emoji: sanitized, count };
```
`getPostReactions` : un `groupBy({ by: ['emoji'], where: { postId }, _count: { emoji: true } })` pour les totaux, plus `findMany({ where: { postId, userId }, select: { emoji: true } })` pour les réactions du lecteur.
Commentaires : la forme servie porte aussi `userIds` et `hasCurrentUser`. NE PAS retirer `userIds` sans avoir vérifié qu'aucun client ne le lit (compatibilité). En attendant, ajouter seulement `select: { userId: true }`.

### Pourquoi cette solution

Le travail reste dans la base, et la charge ne dépend plus du nombre de réactions : 832 Ko contre quelques dizaines d'octets. Se livre avec le premier constat, qui touche les mêmes fichiers. Écarté : lire `reactionSummary` sur le post, juste seulement une fois ce constat livré.

### Témoin à écrire

Suite de PostReactionService : `getEmojiAggregation` appelle `postReaction.count` et jamais `findMany` ; `getPostReactions` rend les mêmes totaux et la même liste `userReactions` qu'avant pour un jeu à 3 emojis. Rouge aujourd'hui sur le premier point.

### Risque et compatibilité

Doubles de test à adapter. Forme servie inchangée pour les posts.

---

## social-13 · Du code sans appelant reste dans le domaine, dont une copie complète de `postReplySnapshot` : ses 250 lignes de tests vérifient la copie morte, pas celle qui sert.

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : en partie corrigé (373bc13bc55) · **Issue** : #26460

**Où** : `src/services/posts/postReplySnapshot.ts:1`, `src/services/posts/__tests__/postReplySnapshot.test.ts:8`, `src/services/engagement/EngagementCounterWrites.ts:157`, `src/services/posts/waveformSamples.ts:38`, `src/routes/me/preferences/preference-registry.ts:272`, `src/services/game/GameArchiveService.ts:31`, `src/services/game/SeasonScheduleService.ts:138`

**Vérifié dans le code** : La copie posts/postReplySnapshot.ts et parseWaveformField ont disparu ; le test vit dans src/__tests__/unit/services/messaging/postReplySnapshot.test.ts et vérifie le module servi.

**Ce qui reste** : Quatre fonctions restent sans appelant en production : debitEngagementCounter (EngagementCounterWrites.ts:157), resolveCompleteCategory (preference-registry.ts:272), lawSeasonCalendar (GameArchiveService.ts:31), primeSeasonSchedule (SeasonScheduleService.ts:138).

### Preuve

Grep dans `src/` et `scripts/` :
- `posts/postReplySnapshot.ts` (90 lignes) : seul importateur, son propre test. La production importe `messaging/postReplySnapshot` (servedPostReply.ts:10, capturePostReplyTo.ts:3). Aucun fichier de test de ce nom dans `messaging/__tests__` ;
- `debitEngagementCounter` : défini l.157, cité seulement par `rawCommandNumber.test.ts` ;
- `parseWaveformField` : cité seulement par `waveformSamples.test.ts` ;
- `resolveCompleteCategory`, `lawSeasonCalendar`, `primeSeasonSchedule` : une seule occurrence, leur définition.

### Effet

Une régression du vrai `postReplySnapshot` (citation d'une story ou d'un post dans une réponse) laisserait la suite verte. Le reste est du bruit que chaque relecture repaie.

### Correctif

1) D'abord sauver le test : dans `src/services/posts/__tests__/postReplySnapshot.test.ts`, remplacer `from '../postReplySnapshot'` par `from '../../messaging/postReplySnapshot'` et lancer ce seul fichier. S'il rougit, l'écart entre les deux copies est réel : adapter le test au comportement servi, puis déplacer le fichier dans `src/services/messaging/__tests__/`.
2) Supprimer `src/services/posts/postReplySnapshot.ts`.
3) Pour chacun des cinq autres symboles : relancer `grep -rnw <symbole> services packages scripts apps --include=*.ts`, supprimer la fonction et les cas de test qui ne portent que sur elle.
4) `npx tsc --noEmit`, puis `node scripts/ci/gates-transverses.mjs gateway`.

### Pourquoi cette solution

Le gain n'est pas le nombre de lignes : les 250 lignes de tests se remettent à protéger le code servi. Écarté : supprimer la copie et son test ensemble, ce qui retirerait la seule couverture trouvée de cette forme.

### Témoin à écrire

Le test repointé EST le témoin. Pas de nouveau test pour les suppressions : la compilation et la suite des fichiers touchés suffisent.

### Risque et compatibilité

Très faible. `primeSeasonSchedule` et `lawSeasonCalendar` peuvent être des points d'accroche prévus : lire leur commentaire avant de supprimer.
