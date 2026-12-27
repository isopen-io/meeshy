/**
 * Migration MongoDB — deux index que la passerelle attend (#26474), sans `prisma db push` (#9035).
 *
 * - User (username), sans égard à la casse (collation `en`, force 2) : retrouver les comptes que nomment les
 *   mentions d'une page de messages. Prisma ne sait pas déclarer une collation : cet index vit ICI, et son seul
 *   lecteur est `services/gateway/src/services/mentions/userIdsByHandle.ts`, qui demande la même. L'index unique
 *   de `username`, sensible à la casse, reste en place à côté.
 * - Reaction (updatedAt, _id) : le rattrapage des réactions depuis une date.
 *
 * Aucune donnée n'est lue ni modifiée. Un index se reconnaît à sa CLÉ et à sa COLLATION ; un index équivalent mais
 * partiel ou épars est SIGNALÉ (sortie 2), jamais remplacé. Idempotente. Le code rend les mêmes réponses avant et
 * après : sans l'index, il parcourt encore la collection.
 *
 * À JOUER SUR LE STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), sauvegarde vérifiée d'abord,
 * hors pic. Retour arrière : `dropIndex` des noms créés.
 *
 * Exécution (DRY_RUN=1 pour simuler) :
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-26-mention-and-reaction-indexes.mongodb.js DRY_RUN=1
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-26-mention-and-reaction-indexes.mongodb.js
 * En production, le même avec `production` et le feu vert (FEU_VERT). Vérification (attendu : IXSCAN) :
 *   db.User.find({ username: { $in: ['alice'] } }).collation({ locale: 'en', strength: 2 }).explain().queryPlanner.winningPlan
 */

const dryRun = process.env.DRY_RUN === '1';

const specs = [
  { collection: 'User', name: 'User_username_ci', key: { username: 1 }, collation: { locale: 'en', strength: 2 } },
  { collection: 'Reaction', name: 'Reaction_updatedAt_id_idx', key: { updatedAt: 1, _id: 1 } },
];

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** MongoDB complète la collation qu'on lui donne : seules la langue et la force se comparent. */
const sameCollation = (index, spec) =>
  spec.collation === undefined
    ? index.collation === undefined
    : index.collation !== undefined && index.collation.locale === spec.collation.locale && index.collation.strength === spec.collation.strength;

const report = { created: [], present: [], blocked: [] };
const collections = db.getCollectionNames();

for (const spec of specs) {
  const existing = collections.includes(spec.collection) ? db.getCollection(spec.collection).getIndexes() : [];
  const match = existing.find((index) => sameKey(index.key, spec.key) && sameCollation(index, spec));

  if (match && (match.partialFilterExpression !== undefined || match.sparse === true)) {
    report.blocked.push(`${spec.collection}.${match.name} — même clé, mais partiel ou épars`);
    continue;
  }
  if (match) {
    report.present.push(`${spec.collection}.${match.name}`);
    continue;
  }
  if (!dryRun) db.getCollection(spec.collection).createIndex(spec.key, spec.collation ? { name: spec.name, collation: spec.collation } : { name: spec.name });
  report.created.push(`${spec.collection}.${spec.name}`);
}

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Index des mentions et des réactions =====');
print(`Créés (${report.created.length}) :`);
report.created.forEach((line) => print(`  + ${line}`));
print(`Déjà présents (${report.present.length}) :`);
report.present.forEach((line) => print(`  = ${line}`));
print(`Bloqués (${report.blocked.length}) :`);
report.blocked.forEach((line) => print(`  ! ${line}`));
if (report.blocked.length > 0) quit(2);
