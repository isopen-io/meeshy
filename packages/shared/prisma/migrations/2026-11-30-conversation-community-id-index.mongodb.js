/**
 * Migration MongoDB — l'index `communityId` de `Conversation` (#20930, suivi de l'audit de #16711), sans `prisma db push` (#9035).
 *
 * La sortie d'une communauté (`exitEverySalon`, `services/gateway/src/services/conversations/communitySalonExit.ts`) et
 * le rattrapage des anciens membres (`communitySalonReconciliation.ts`) lisent les salons d'une communauté par
 * `conversation.findMany({ where: { communityId } })`. Sans index sur `communityId`, chaque lecture parcourait la
 * collection `Conversation` entière (COLLSCAN), et une sortie, un retrait ou une désactivation en déclenche une.
 * Avec (communityId), la lecture est un IXSCAN qui ne touche que les salons de la communauté. Un index NON unique.
 *
 * Aucune donnée n'est lue ni modifiée, aucun index existant n'est touché. Un index se reconnaît à sa CLÉ : présent
 * sous un autre nom, il est laissé tel quel (un `prisma db push` ultérieur refuserait alors le nom
 * `Conversation_communityId_idx` : renommer à la main, ce dépôt ne pousse plus le schéma, #9035). Un index de même clé
 * mais PARTIEL, ÉPARS ou à COLLATION propre ne sert pas ces lectures : il est signalé (sortie 2), jamais remplacé — à
 * arbitrer à la main. Idempotente.
 *
 * À JOUER SUR LE STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), sauvegarde vérifiée d'abord,
 * hors pic, après avoir relevé `db.Conversation.estimatedDocumentCount()`. Retour arrière :
 * `db.Conversation.dropIndex('Conversation_communityId_idx')`, rien d'autre n'ayant été touché.
 *
 * Mesure avant / après (critère de fin de #20930) — sur le STAGING (`meeshy-database-staging`) ; en production, le
 * même fichier contre `meeshy-database`, seulement après le feu vert du porteur :
 *   docker exec -i meeshy-database-staging mongosh meeshy --quiet --eval '
 *     const c = db.Conversation.findOne({ communityId: { $ne: null } }, { communityId: 1 });
 *     printjson(db.Conversation.find({ communityId: c.communityId }, { _id: 1 }).explain("executionStats").executionStats)'
 *   (avant : COLLSCAN, totalDocsExamined = la collection ; après : IXSCAN, totalDocsExamined = les salons)
 *   docker exec -i -e DRY_RUN=1 meeshy-database-staging mongosh meeshy --quiet < 2026-11-30-conversation-community-id-index.mongodb.js
 *   docker exec -i meeshy-database-staging mongosh meeshy --quiet < 2026-11-30-conversation-community-id-index.mongodb.js
 */

const dryRun = process.env.DRY_RUN === '1';

const specs = [{ collection: 'Conversation', name: 'Conversation_communityId_idx', key: { communityId: 1 } }];

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const servesTheReads = (index) => index.partialFilterExpression === undefined && index.sparse !== true && index.collation === undefined;

const report = { created: [], present: [], blocked: [] };
const collections = db.getCollectionNames();

for (const spec of specs) {
  const existing = collections.includes(spec.collection) ? db.getCollection(spec.collection).getIndexes() : [];
  const match = existing.find((index) => sameKey(index.key, spec.key));

  if (match && !servesTheReads(match)) {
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

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Index des salons d’une communauté =====');
print(`Créés (${report.created.length}) :`);
report.created.forEach((line) => print(`  + ${line}`));
print(`Déjà présents (${report.present.length}) :`);
report.present.forEach((line) => print(`  = ${line}`));
print(`Bloqués (${report.blocked.length}) :`);
report.blocked.forEach((line) => print(`  ! ${line}`));
if (report.blocked.length > 0) quit(2);
