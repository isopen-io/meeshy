/**
 * Migration MongoDB — les index des liens de partage et des jetons de parrainage (#26461), sans `prisma db push`
 * (#9035). Ces recherches parcouraient toute la collection.
 *
 * - ConversationShareLink (conversationId, isActive) : fermer, supprimer ou relire les liens d'une conversation.
 * - ConversationShareLink (createdBy, createdAt) : « mes liens », du plus récent au plus ancien.
 * - AffiliateToken (createdBy) : les jetons de parrainage d'une personne.
 * - AffiliateRelation (affiliateTokenId, referredUserId) : un parrainage, et le compte des filleuls d'un jeton.
 *
 * Aucune donnée n'est lue ni modifiée. Un index se reconnaît à sa CLÉ ; un index de même clé mais partiel, épars ou à
 * collation propre est SIGNALÉ (sortie 2), jamais remplacé. Idempotente. Le code rend les mêmes réponses avant et
 * après : sans l'index, il parcourt encore la collection.
 *
 * À JOUER SUR LE STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), sauvegarde vérifiée d'abord,
 * hors pic. Retour arrière : `dropIndex` des noms créés.
 *
 * Exécution (DRY_RUN=1 pour simuler) :
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-26-link-and-token-indexes.mongodb.js DRY_RUN=1
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-26-link-and-token-indexes.mongodb.js
 * En production, le même avec `production` et le feu vert (FEU_VERT). Vérification (attendu : IXSCAN) :
 *   db.AffiliateToken.find({ createdBy: new ObjectId() }).explain().queryPlanner.winningPlan
 */

const dryRun = process.env.DRY_RUN === '1';

const specs = [
  { collection: 'ConversationShareLink', name: 'ConversationShareLink_conversationId_isActive_idx', key: { conversationId: 1, isActive: 1 } },
  { collection: 'ConversationShareLink', name: 'ConversationShareLink_createdBy_createdAt_idx', key: { createdBy: 1, createdAt: 1 } },
  { collection: 'AffiliateToken', name: 'AffiliateToken_createdBy_idx', key: { createdBy: 1 } },
  { collection: 'AffiliateRelation', name: 'AffiliateRelation_affiliateTokenId_referredUserId_idx', key: { affiliateTokenId: 1, referredUserId: 1 } },
];

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const servesEveryRead = (index) => index.partialFilterExpression === undefined && index.sparse !== true && index.collation === undefined;

const report = { created: [], present: [], blocked: [] };
const collections = db.getCollectionNames();

for (const spec of specs) {
  const existing = collections.includes(spec.collection) ? db.getCollection(spec.collection).getIndexes() : [];
  const match = existing.find((index) => sameKey(index.key, spec.key));

  if (match && !servesEveryRead(match)) {
    report.blocked.push(`${spec.collection}.${match.name} — même clé, mais partiel, épars ou à collation propre`);
    continue;
  }
  if (match) {
    report.present.push(`${spec.collection}.${match.name}`);
    continue;
  }
  if (!dryRun) db.getCollection(spec.collection).createIndex(spec.key, { name: spec.name });
  report.created.push(`${spec.collection}.${spec.name}`);
}

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Index des liens et des jetons =====');
print(`Créés (${report.created.length}) :`);
report.created.forEach((line) => print(`  + ${line}`));
print(`Déjà présents (${report.present.length}) :`);
report.present.forEach((line) => print(`  = ${line}`));
print(`Bloqués (${report.blocked.length}) :`);
report.blocked.forEach((line) => print(`  ! ${line}`));
if (report.blocked.length > 0) quit(2);
