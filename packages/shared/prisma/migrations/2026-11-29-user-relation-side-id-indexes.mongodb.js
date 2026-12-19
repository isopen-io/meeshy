/**
 * Migration MongoDB — les index (userLowId, _id) et (userHighId, _id) de `UserRelation` (#20973, suivi de l'audit de
 * #20923), sans `prisma db push` (#9035).
 *
 * `liensStockesAuMoins` (`services/gateway/src/services/friendship.ts`), qui énumère les Proches et les Sangs d'un
 * compte qui quitte, filtre `$or: [{ userLowId: sujet }, { userHighId: sujet }]`, pagine par `_id > curseur` et trie
 * sur `_id`. Avec les seuls index existants, (userLowId, userHighId) et (userHighId), chaque page relisait et triait en
 * mémoire toutes les lignes du sujet. Avec (userLowId, _id) et (userHighId, _id), chaque branche du `$or` se lit par
 * IXSCAN déjà rangé par `_id`, et la page se fusionne (SORT_MERGE) sans tri en mémoire. Deux index NON uniques.
 *
 * Aucune donnée n'est lue ni modifiée, aucune collection n'est créée (absente, elle est signalée), aucun index existant n'est touché (l'index (userHighId) reste : il sert les
 * lectures qui ne trient pas). Un index se reconnaît à sa CLÉ : présent sous un autre nom, il est laissé tel quel. Un
 * index de même clé mais PARTIEL, ÉPARS ou à COLLATION propre ne sert pas ces lectures : il est signalé (sortie 2),
 * jamais remplacé — à arbitrer à la main. Idempotente.
 *
 * À JOUER SUR LE STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), sauvegarde vérifiée d'abord,
 * hors pic, après avoir relevé `db.UserRelation.estimatedDocumentCount()`. Retour arrière :
 * `db.UserRelation.dropIndex('UserRelation_userLowId_id_idx')` et `db.UserRelation.dropIndex('UserRelation_userHighId_id_idx')`,
 * rien d'autre n'ayant été touché.
 *
 * Exécution (DRY_RUN=1 pour simuler), puis relecture et mesure — sur le STAGING (`meeshy-database-staging`) ; en
 * production, le même fichier contre `meeshy-database`, seulement après le feu vert du porteur :
 *   docker exec -i -e DRY_RUN=1 meeshy-database-staging mongosh meeshy --quiet < 2026-11-29-user-relation-side-id-indexes.mongodb.js
 *   docker exec -i meeshy-database-staging mongosh meeshy --quiet < 2026-11-29-user-relation-side-id-indexes.mongodb.js
 *   docker exec -i meeshy-database-staging mongosh meeshy --quiet --eval '
 *     const s = db.UserRelation.findOne()?.userLowId;
 *     printjson(db.UserRelation.find({ $or: [{ userLowId: s }, { userHighId: s }] }).sort({ _id: 1 }).limit(500).explain().queryPlanner.winningPlan)'
 *   (attendu : un SORT_MERGE sur deux IXSCAN, UserRelation_userLowId_id_idx et UserRelation_userHighId_id_idx ; plus de SORT)
 */

const dryRun = process.env.DRY_RUN === '1';

const specs = [
  { collection: 'UserRelation', name: 'UserRelation_userLowId_id_idx', key: { userLowId: 1, _id: 1 } },
  { collection: 'UserRelation', name: 'UserRelation_userHighId_id_idx', key: { userHighId: 1, _id: 1 } },
];

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const servesTheReads = (index) => index.partialFilterExpression === undefined && index.sparse !== true && index.collation === undefined;

const report = { created: [], present: [], blocked: [], absent: [] };
const collections = db.getCollectionNames();

for (const spec of specs) {
  if (!collections.includes(spec.collection)) {
    report.absent.push(`${spec.collection}.${spec.name} — collection absente, rien n’est créé (mauvaise base ?)`);
    continue;
  }
  const existing = db.getCollection(spec.collection).getIndexes();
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

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Index des liens d’un compte =====');
print(`Créés (${report.created.length}) :`);
report.created.forEach((line) => print(`  + ${line}`));
print(`Déjà présents (${report.present.length}) :`);
report.present.forEach((line) => print(`  = ${line}`));
print(`Bloqués (${report.blocked.length}) :`);
report.blocked.forEach((line) => print(`  ! ${line}`));
print(`Collection absente (${report.absent.length}) :`);
report.absent.forEach((line) => print(`  ? ${line}`));
if (report.blocked.length > 0) quit(2);
