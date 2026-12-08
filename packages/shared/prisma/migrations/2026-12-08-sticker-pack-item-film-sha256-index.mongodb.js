/**
 * Migration MongoDB — pose l'index de `StickerPackItem.filmSha256` (#22860),
 * sans `prisma db push` (même raisons et même méthode que
 * `2026-10-25-sticker-pack-item-sha256-index.mongodb.js`, #10188).
 *
 * `GET /api/v1/pack-assets/<sha16>.lottie` résout l'adresse du FILM d'un
 * sticker animé par le préfixe de son empreinte (`StickerPackAssets`,
 * passerelle) : sans index, chaque adresse de film parcourrait tous les items
 * de packs. La colonne est neuve et facultative : un item sans film ne la porte
 * pas, et rien d'existant n'est réécrit.
 *
 * Additive et idempotente : un index se reconnaît à sa CLÉ ; présent, rien ne
 * se passe. Non unique : deux packs peuvent garder le même film.
 *
 * Exécution (DRY_RUN=1 pour simuler, staging d'abord) :
 *   docker exec -i -e DRY_RUN=1 meeshy-database-staging mongosh meeshy --quiet < 2026-12-08-sticker-pack-item-film-sha256-index.mongodb.js
 *   docker exec -i meeshy-database-staging mongosh meeshy --quiet < 2026-12-08-sticker-pack-item-film-sha256-index.mongodb.js
 */

const dryRun = process.env.DRY_RUN === '1';

const specs = [
  { collection: 'StickerPackItem', name: 'StickerPackItem_filmSha256_idx', key: { filmSha256: 1 } },
];

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const duplicateGroups = (collection, key) => {
  const id = Object.fromEntries(Object.keys(key).map((field) => [field, `$${field}`]));
  const [row] = db.getCollection(collection).aggregate([
    { $group: { _id: id, n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } },
    { $count: 'groups' },
  ]).toArray();
  return row ? row.groups : 0;
};

const report = { created: [], present: [], blocked: [] };
const collections = db.getCollectionNames();

for (const spec of specs) {
  const existing = collections.includes(spec.collection)
    ? db.getCollection(spec.collection).getIndexes()
    : [];
  const match = existing.find((index) => sameKey(index.key, spec.key));

  if (match && (match.unique || !spec.unique)) {
    report.present.push(`${spec.collection}.${match.name}`);
    continue;
  }

  if (spec.unique && !spec.partialFilterExpression && collections.includes(spec.collection)) {
    const groups = duplicateGroups(spec.collection, spec.key);
    if (groups > 0) {
      report.blocked.push(`${spec.collection}.${spec.name} — ${groups} groupe(s) en doublon`);
      continue;
    }
  }

  const options = { name: spec.name };
  if (spec.unique) options.unique = true;
  if (spec.partialFilterExpression) options.partialFilterExpression = spec.partialFilterExpression;

  if (!dryRun) {
    if (match) db.getCollection(spec.collection).dropIndex(match.name);
    db.getCollection(spec.collection).createIndex(spec.key, options);
  }
  report.created.push(`${spec.collection}.${spec.name}${match ? ` (remplace ${match.name}, non unique)` : ''}`);
}

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Index du schéma =====');
print(`Créés (${report.created.length}) :`);
report.created.forEach((line) => print(`  + ${line}`));
print(`Déjà présents (${report.present.length})`);
print(`Bloqués par des doublons (${report.blocked.length}) :`);
report.blocked.forEach((line) => print(`  ! ${line}`));
if (report.blocked.length > 0) quit(2);
