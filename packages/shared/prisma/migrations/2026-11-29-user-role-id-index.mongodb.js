/**
 * Migration MongoDB — l'index (role, _id) de `User` (#20923, suivi de l'audit de #20866), sans `prisma db push` (#9035).
 *
 * Les lectures de l'équipe (`teamAccountIds`, `teamPeerCandidates`, `services/gateway/src/services/relations/teamPeers.ts`)
 * filtrent `role: { $in: [rôles de l'équipe] }`, paginent par `_id > curseur` et trient sur `_id`. Sans index sur
 * `role`, chaque page parcourait la collection `User` entière, et une sortie de compte en lit plusieurs (cinq
 * réconciliations et `forgetTeamCircles`). Avec (role, _id), chaque rôle se lit par IXSCAN, déjà rangé par `_id`, et
 * la page se fusionne (SORT_MERGE) sans tri en mémoire. Un index NON unique.
 *
 * Aucune donnée n'est lue ni modifiée, aucun index existant n'est touché. Un index se reconnaît à sa CLÉ : présent
 * sous un autre nom, il est laissé tel quel (un `prisma db push` ultérieur refuserait alors le nom `User_role_id_idx` :
 * renommer à la main, ce dépôt ne pousse plus le schéma, #9035). Un index de même clé mais PARTIEL, ÉPARS ou à COLLATION propre ne sert
 * pas ces lectures : il est signalé (sortie 2), jamais remplacé — à arbitrer à la main. Idempotente.
 *
 * À JOUER SUR LE STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), sauvegarde vérifiée d'abord,
 * hors pic, après avoir relevé `db.User.estimatedDocumentCount()`. Retour arrière : `db.User.dropIndex('User_role_id_idx')`,
 * rien d'autre n'ayant été touché.
 *
 * Exécution (DRY_RUN=1 pour simuler), puis relecture et mesure — sur le STAGING (`meeshy-database-staging`) ; en
 * production, le même fichier contre `meeshy-database`, seulement après le feu vert du porteur :
 *   docker exec -i -e DRY_RUN=1 meeshy-database-staging mongosh meeshy --quiet < 2026-11-29-user-role-id-index.mongodb.js
 *   docker exec -i meeshy-database-staging mongosh meeshy --quiet < 2026-11-29-user-role-id-index.mongodb.js
 *   docker exec -i meeshy-database-staging mongosh meeshy --quiet --eval '
 *     printjson(db.User.find({ role: { $in: ["ADMIN", "MODERATOR"] } }).sort({ _id: 1 }).limit(500).explain().queryPlanner.winningPlan)'
 *   (attendu : des IXSCAN sur User_role_id_idx, plus aucun COLLSCAN)
 */

const dryRun = process.env.DRY_RUN === '1';

const specs = [{ collection: 'User', name: 'User_role_id_idx', key: { role: 1, _id: 1 } }];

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

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Index des lectures de l’équipe =====');
print(`Créés (${report.created.length}) :`);
report.created.forEach((line) => print(`  + ${line}`));
print(`Déjà présents (${report.present.length}) :`);
report.present.forEach((line) => print(`  = ${line}`));
print(`Bloqués (${report.blocked.length}) :`);
report.blocked.forEach((line) => print(`  ! ${line}`));
if (report.blocked.length > 0) quit(2);
