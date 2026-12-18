/**
 * Migration MongoDB — les index UNIQUES des versions publiées des packs de stickers de tiers (#23143),
 * sans `prisma db push` (même raisons et même méthode que `2026-10-01-schema-indexes.mongodb.js`, #9035).
 *
 * `StickerPackRevision` est une collection NEUVE : approuver une proposition y publie la version N+1 de
 * son slug, un manifeste IMMUABLE. Ses deux index uniques sont ce qui le garde immuable :
 *  - `(slug, rev)` UNIQUE : une version d'un pack n'existe qu'une fois, et ne se réécrit jamais ;
 *  - `packId` UNIQUE : une proposition publie au plus une version, même approuvée deux fois à la fois.
 * La passerelle s'appuie sur eux (P2002) : sans eux, deux approbations simultanées publieraient deux
 * manifestes sous le même numéro.
 *
 * À JOUER AVANT le déploiement de la passerelle qui publie les versions : staging d'abord ; en production,
 * feu vert du porteur et sauvegarde vérifiée (#9223). Additive et idempotente : un index se reconnaît à sa
 * CLÉ ; présent et unique, rien ne se passe ; présent NON unique, il est remplacé. Les DOUBLONS sont
 * relevés AVANT toute écriture : un index qu'ils bloquent n'est pas posé, le script le dit et sort en
 * code 2. Retour arrière : `dropIndex` des noms créés.
 *
 * Exécution (DRY_RUN=1 pour simuler, staging d'abord) :
 *   docker exec -i -e DRY_RUN=1 meeshy-database-staging mongosh meeshy --quiet < 2026-12-11-sticker-pack-revision-indexes.mongodb.js
 *   docker exec -i meeshy-database-staging mongosh meeshy --quiet < 2026-12-11-sticker-pack-revision-indexes.mongodb.js
 */

const dryRun = process.env.DRY_RUN === '1';

const specs = [
  { collection: 'StickerPackRevision', name: 'StickerPackRevision_slug_rev_key', key: { slug: 1, rev: 1 }, unique: true },
  { collection: 'StickerPackRevision', name: 'StickerPackRevision_packId_key', key: { packId: 1 }, unique: true },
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

  if (match && match.unique) {
    report.present.push(`${spec.collection}.${match.name}`);
    continue;
  }

  if (collections.includes(spec.collection)) {
    const groups = duplicateGroups(spec.collection, spec.key);
    if (groups > 0) {
      report.blocked.push(`${spec.collection}.${spec.name} — ${groups} groupe(s) en doublon`);
      continue;
    }
  }

  if (!dryRun) {
    if (match) db.getCollection(spec.collection).dropIndex(match.name);
    db.getCollection(spec.collection).createIndex(spec.key, { name: spec.name, unique: true });
  }
  report.created.push(`${spec.collection}.${spec.name}${match ? ` (remplace ${match.name}, non unique)` : ''}`);
}

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Index des versions de packs de stickers =====');
print(`Créés (${report.created.length}) :`);
report.created.forEach((line) => print(`  + ${line}`));
print(`Déjà présents (${report.present.length})`);
print(`Bloqués par des doublons (${report.blocked.length}) :`);
report.blocked.forEach((line) => print(`  ! ${line}`));
if (report.blocked.length > 0) quit(2);
