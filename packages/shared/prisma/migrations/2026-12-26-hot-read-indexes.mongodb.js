/**
 * Migration MongoDB — les index des lectures les plus fréquentes qui triaient ou parcouraient des collections
 * entières (#26461), sans `prisma db push` (#9035).
 *
 * - Message (conversationId, deletedAt, createdAt, _id) : ouvrir une conversation. L'ordre servi est
 *   (createdAt, _id) ; sans `_id` dans l'index, MongoDB triait tout l'historique en mémoire.
 * - Post (type, createdAt, _id) : une page du fil ou des réels, même défaut.
 * - PostComment (postId, likeCount) : les premiers commentaires d'un post, par mentions « j'aime ».
 * - TrackingLink (conversationId, originalUrl) et (createdBy, originalUrl) : retrouver le lien suivi d'une
 *   adresse à chaque lien écrit, et la liste des liens d'une personne.
 * - TrackingLinkClick (trackingLinkId, clickedAt) : chaque clic public et les statistiques d'un lien.
 * - AffiliateRelation (affiliateUserId, createdAt) : les filleuls d'une personne.
 * - MessageStatusEntry (conversationId, participantId, exactReadAt) : quitter une conversation relisait tous les
 *   accusés du lecteur dans ce fil (10 000 documents lus contre 5).
 * - PostReaction (postId, createdAt) : les dernières réactions d'un post, à chaque commentaire.
 * - PostMedia (filePath) : retrouver l'auteur d'une voix copiée.
 * - Notification (messageId) : modifier, supprimer ou masquer un message parcourait toute la collection, deux fois.
 * - Notification (context.commentId) et (metadata.commentId) : supprimer ou modifier un commentaire parcourait
 *   toute la collection. Un chemin de `Json` ne se déclare pas dans Prisma : ces deux-là vivent ICI, et CREUX
 *   (`sparse`), car une notification qui ne parle d'aucun commentaire n'a pas à y entrer.
 *
 * Aucune donnée n'est lue ni modifiée. Un index se reconnaît à sa CLÉ ; un index de même clé mais partiel, à
 * collation propre, ou épars alors qu'on le veut complet, est SIGNALÉ (sortie 2), jamais remplacé. Idempotente.
 *
 * Les anciens index que Message, Post et PostReaction n'utilisent plus (préfixes des nouveaux) ne se retirent que sur
 * demande explicite, DROP_REDUNDANT=1, et seulement si le nouvel index existe déjà : on joue d'abord la création,
 * on vérifie les plans, on retire ensuite.
 *
 * À JOUER SUR LE STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), sauvegarde vérifiée d'abord,
 * hors pic (la construction ne verrouille la collection qu'à son début et à sa fin). Retour arrière : `dropIndex`
 * des noms créés.
 *
 * Exécution (DRY_RUN=1 pour simuler) :
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-26-hot-read-indexes.mongodb.js DRY_RUN=1
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-26-hot-read-indexes.mongodb.js
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-26-hot-read-indexes.mongodb.js DROP_REDUNDANT=1
 * En production, le même avec `production` et le feu vert (FEU_VERT). Vérification (attendu :
 * aucun étage SORT) :
 *   db.Post.find({ type: 'POST' }).sort({ createdAt: -1, _id: -1 }).limit(20).explain().queryPlanner.winningPlan
 */

const dryRun = process.env.DRY_RUN === '1';
const dropRedundant = process.env.DROP_REDUNDANT === '1';

const specs = [
  {
    collection: 'Message',
    name: 'Message_conversationId_deletedAt_createdAt_id_idx',
    key: { conversationId: 1, deletedAt: 1, createdAt: 1, _id: 1 },
    replaces: { conversationId: 1, deletedAt: 1, createdAt: 1 },
  },
  { collection: 'Post', name: 'Post_type_createdAt_id_idx', key: { type: 1, createdAt: 1, _id: 1 }, replaces: { type: 1, createdAt: 1 } },
  { collection: 'PostComment', name: 'PostComment_postId_likeCount_idx', key: { postId: 1, likeCount: 1 } },
  { collection: 'TrackingLink', name: 'TrackingLink_conversationId_originalUrl_idx', key: { conversationId: 1, originalUrl: 1 } },
  { collection: 'TrackingLink', name: 'TrackingLink_createdBy_originalUrl_idx', key: { createdBy: 1, originalUrl: 1 } },
  { collection: 'TrackingLinkClick', name: 'TrackingLinkClick_trackingLinkId_clickedAt_idx', key: { trackingLinkId: 1, clickedAt: 1 } },
  { collection: 'AffiliateRelation', name: 'AffiliateRelation_affiliateUserId_createdAt_idx', key: { affiliateUserId: 1, createdAt: 1 } },
  {
    collection: 'MessageStatusEntry',
    name: 'MessageStatusEntry_conversationId_participantId_exactReadAt_idx',
    key: { conversationId: 1, participantId: 1, exactReadAt: 1 },
  },
  { collection: 'PostReaction', name: 'PostReaction_postId_createdAt_idx', key: { postId: 1, createdAt: 1 }, replaces: { postId: 1 } },
  { collection: 'PostMedia', name: 'PostMedia_filePath_idx', key: { filePath: 1 } },
  { collection: 'Notification', name: 'Notification_messageId_idx', key: { messageId: 1 } },
  { collection: 'Notification', name: 'Notification_context_commentId_idx', key: { 'context.commentId': 1 }, sparse: true },
  { collection: 'Notification', name: 'Notification_metadata_commentId_idx', key: { 'metadata.commentId': 1 }, sparse: true },
];

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const servesEveryRead = (index, spec) =>
  index.partialFilterExpression === undefined && (index.sparse !== true || spec.sparse === true) && index.collation === undefined;

const report = { created: [], present: [], dropped: [], blocked: [] };
const collections = db.getCollectionNames();

for (const spec of specs) {
  const existing = collections.includes(spec.collection) ? db.getCollection(spec.collection).getIndexes() : [];
  const match = existing.find((index) => sameKey(index.key, spec.key));

  if (match && !servesEveryRead(match, spec)) {
    report.blocked.push(`${spec.collection}.${match.name} — même clé, mais partiel, épars ou à collation propre`);
    continue;
  }

  if (!match) {
    if (!dryRun) db.getCollection(spec.collection).createIndex(spec.key, spec.sparse ? { name: spec.name, sparse: true } : { name: spec.name });
    report.created.push(`${spec.collection}.${spec.name}`);
    continue;
  }

  report.present.push(`${spec.collection}.${match.name}`);
  const redundant = dropRedundant && spec.replaces ? existing.find((index) => sameKey(index.key, spec.replaces)) : undefined;
  if (!redundant || redundant.unique) continue;
  if (!dryRun) db.getCollection(spec.collection).dropIndex(redundant.name);
  report.dropped.push(`${spec.collection}.${redundant.name}`);
}

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Index des lectures fréquentes =====');
print(`Créés (${report.created.length}) :`);
report.created.forEach((line) => print(`  + ${line}`));
print(`Déjà présents (${report.present.length}) :`);
report.present.forEach((line) => print(`  = ${line}`));
print(`Retirés car redondants (${report.dropped.length}) :`);
report.dropped.forEach((line) => print(`  - ${line}`));
print(`Bloqués (${report.blocked.length}) :`);
report.blocked.forEach((line) => print(`  ! ${line}`));
if (report.blocked.length > 0) quit(2);
