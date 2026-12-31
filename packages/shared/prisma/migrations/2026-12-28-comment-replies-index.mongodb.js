/**
 * Migration MongoDB — l'index des réponses d'un commentaire (#26682), sans `prisma db push` (#9035).
 *
 * PostComment (parentId, createdAt, _id) : déplier un fil de réponses. L'ordre servi est (createdAt, _id) ; l'index
 * d'avant ne portait que `parentId`, donc MongoDB triait en mémoire toutes les réponses à chaque page.
 *
 * Aucune donnée n'est lue ni modifiée. Un index se reconnaît à sa CLÉ ; un index de même clé mais partiel, épars ou à
 * collation propre est SIGNALÉ (sortie 2), jamais remplacé. Idempotente.
 *
 * L'ancien index (parentId) est un préfixe du nouveau. Il ne se retire que sur demande explicite, DROP_REDUNDANT=1, et
 * seulement si le nouveau existe déjà : créer, vérifier le plan, retirer ensuite.
 *
 * À JOUER SUR LE STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), sauvegarde vérifiée d'abord,
 * hors pic. Retour arrière : `dropIndex` du nom créé, après avoir recréé (parentId) s'il a été retiré.
 *
 * Exécution (DRY_RUN=1 pour simuler) :
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-28-comment-replies-index.mongodb.js DRY_RUN=1
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-28-comment-replies-index.mongodb.js
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-28-comment-replies-index.mongodb.js DROP_REDUNDANT=1
 * En production, le même avec `production` et le feu vert (FEU_VERT). Vérification (attendu : aucun étage SORT) :
 *   db.PostComment.find({ parentId: ObjectId('<id>') }).sort({ createdAt: 1, _id: 1 }).limit(20).explain().queryPlanner.winningPlan
 */

const dryRun = process.env.DRY_RUN === '1';
const dropRedundant = process.env.DROP_REDUNDANT === '1';

const specs = [
  {
    collection: 'PostComment',
    name: 'PostComment_parentId_createdAt_id_idx',
    key: { parentId: 1, createdAt: 1, _id: 1 },
    replaces: { parentId: 1 },
  },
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

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Index des réponses d’un commentaire =====');
print(`Créés (${report.created.length}) :`);
report.created.forEach((line) => print(`  + ${line}`));
print(`Déjà présents (${report.present.length}) :`);
report.present.forEach((line) => print(`  = ${line}`));
print(`Retirés car redondants (${report.dropped.length}) :`);
report.dropped.forEach((line) => print(`  - ${line}`));
print(`Bloqués (${report.blocked.length}) :`);
report.blocked.forEach((line) => print(`  ! ${line}`));
if (report.blocked.length > 0) quit(2);
