/**
 * Migration MongoDB — l'index des adresses d'un profil (#26557), sans `prisma db push` (#9035).
 *
 * - ProfileAddress (userId, position) : lire les adresses d'une personne, dans leur ordre. Déclaré au schéma, il
 *   n'avait aucun fichier et manquait partout ; la collection naît avec lui là où elle n'existe pas encore.
 *
 * Aucune donnée n'est lue ni modifiée. Un index se reconnaît à sa CLÉ ; un index de même clé mais partiel, épars ou à
 * collation propre est SIGNALÉ (sortie 2), jamais remplacé. Idempotente. Le code rend les mêmes réponses avant et après.
 *
 * À JOUER SUR LE STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), sauvegarde vérifiée d'abord.
 * Retour arrière : `db.ProfileAddress.dropIndex('ProfileAddress_userId_position_idx')`.
 *
 * Exécution (DRY_RUN=1 pour simuler) :
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-26-profile-address-index.mongodb.js DRY_RUN=1
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-26-profile-address-index.mongodb.js
 * En production, le même avec `production` et le feu vert (FEU_VERT). Vérification (attendu : IXSCAN) :
 *   db.ProfileAddress.find({ userId: new ObjectId() }).sort({ position: 1 }).explain().queryPlanner.winningPlan
 */
const dryRun = process.env.DRY_RUN === '1';

const specs = [
  { collection: 'ProfileAddress', name: 'ProfileAddress_userId_position_idx', key: { userId: 1, position: 1 } },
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

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Index des adresses d’un profil =====');
print(`Créés (${report.created.length}) :`);
report.created.forEach((line) => print(`  + ${line}`));
print(`Déjà présents (${report.present.length}) :`);
report.present.forEach((line) => print(`  = ${line}`));
print(`Bloqués (${report.blocked.length}) :`);
report.blocked.forEach((line) => print(`  ! ${line}`));
if (report.blocked.length > 0) quit(2);
