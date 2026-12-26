/**
 * Migration MongoDB — deux index sur la personne qui a créé (#26570), sans `prisma db push` (#9035).
 *
 * - Community (createdBy) : chaque fil de publications, les favoris et la liste des communautés cherchent les communautés
 *   d'une personne (`services/posts/communityVisibility.ts`). Sans l'index, chacun relit toute la collection.
 * - CallSession (initiatorId) : l'écran « Progression » compte les appels qu'elle a lancés (`GlobalAchievements.ts`).
 *
 * Aucun n'est unique, aucun n'expire : rien n'est lu, modifié ni effacé. Le code rend les mêmes réponses avant et après.
 * Un index se reconnaît à sa CLÉ ; rien ne se passe s'il existe. Idempotente. Une base qui ne rend aucune collection
 * (accès refusé, mauvais nom) sort en 2 : ce n'est jamais « 0 créé, tout va bien ».
 *
 * À JOUER SUR LE STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), sauvegarde vérifiée d'abord.
 * Retour arrière : `dropIndex` des noms créés.
 *
 * Exécution sur l'hôte, par un FICHIER et avec l'accès de la base (`$U`, jamais affiché). DRY_RUN=1 pour simuler :
 *   docker exec -i -e U -e DRY_RUN=1 meeshy-database-staging sh -c \
 *     'cat > /tmp/m.js; mongosh "$U" --quiet /tmp/m.js; echo "sortie $?"; rm -f /tmp/m.js' < 2026-12-26-creator-indexes.mongodb.js
 * Relecture : `node scripts/ci/index-du-schema.mjs --releve | … | node scripts/ci/index-du-schema.mjs --comparer`.
 */

const dryRun = process.env.DRY_RUN === '1';

const specs = [
  { collection: 'Community', name: 'Community_createdBy_idx', key: { createdBy: 1 } },
  { collection: 'CallSession', name: 'CallSession_initiatorId_idx', key: { initiatorId: 1 } },
];

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const report = { created: [], present: [] };
const collections = db.getCollectionNames();

for (const spec of collections.length > 0 ? specs : []) {
  const existing = collections.includes(spec.collection) ? db.getCollection(spec.collection).getIndexes() : [];
  const match = existing.find((index) => sameKey(index.key, spec.key));
  if (match) {
    report.present.push(`${spec.collection}.${match.name}`);
    continue;
  }
  if (!dryRun) db.getCollection(spec.collection).createIndex(spec.key, { name: spec.name });
  report.created.push(`${spec.collection}.${spec.name}`);
}

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Index sur la personne qui a créé =====');
print(`Créés (${report.created.length}) :`);
report.created.forEach((line) => print(`  + ${line}`));
print(`Déjà présents (${report.present.length}) :`);
report.present.forEach((line) => print(`  = ${line}`));
if (collections.length === 0) {
  print('ILLISIBLE : la base ne rend aucune collection. Rien n’a été fait.');
  quit(2);
}
