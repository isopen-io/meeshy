/**
 * Migration MongoDB — les uniques du compteur d'Étincelles et des défis de groupe (#21221), sans `prisma db push` (#9035).
 *
 * Trois modèles du Jeu déclarent une unicité que seule la base peut tenir : Prisma pour MongoDB ne pose aucun index de
 * lui-même, et sans index unique un `upsert` n'est qu'une lecture suivie d'une écriture — deux écrivains qui se croisent
 * font deux lignes. Trois index UNIQUES, nommés comme le client Prisma les nomme (`<Modèle>_<champs>_key`) :
 * - GameSparksDay (day)                              — un compteur d'Étincelles par jour ;
 * - GameGroupChallenge (conversationId, weekKey)     — un défi de groupe par conversation et par semaine ;
 * - GameGroupChallengePart (challengeId, userId)     — une part par membre et par défi.
 *
 * Pourquoi CRÉER une collection absente (en production, les trois l'étaient, mesuré le 2026-12-01) : Prisma la crée de
 * toute façon à la première écriture, mais SANS l'unique. Si ce script la sautait, la première semaine de défis
 * s'écrirait sans garde, et le jour où l'on jouerait le script il trouverait peut-être déjà des doublons à démêler à la
 * main. La créer vide, index posé, ferme cette fenêtre avant que la passerelle promue n'écrive. Une collection vide ne
 * coûte rien et ne change aucune lecture.
 *
 * Mêmes règles que `2026-10-31-user-relation-indexes.mongodb.js` et `2026-11-29-user-role-id-index.mongodb.js` : un index
 * se reconnaît à sa CLÉ ; présent et unique, rien ne se passe ; un index NON unique de même clé est converti en place
 * (verrou `prepareUnique`, comptage, `collMod … unique`) ; un doublon est COMPTÉ et SIGNALÉ (sortie 2), jamais forcé ni
 * supprimé. Aucune donnée n'est lue hors du comptage, aucune n'est modifiée. Idempotente — la rejouer ne change rien.
 *
 * À JOUER SUR LE STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), sauvegarde vérifiée d'abord.
 * Retour arrière (rien d'autre n'ayant été touché ; une collection créée ici et restée vide peut aussi être retirée) :
 *   db.GameSparksDay.dropIndex('GameSparksDay_day_key')
 *   db.GameGroupChallenge.dropIndex('GameGroupChallenge_conversationId_weekKey_key')
 *   db.GameGroupChallengePart.dropIndex('GameGroupChallengePart_challengeId_userId_key')
 *   (et, seulement si `countDocuments()` rend 0 : db.<Collection>.drop())
 *
 * Exécution (DRY_RUN=1 pour simuler), puis relecture — sur le STAGING (`meeshy-database-staging`) ; en production, le
 * même fichier contre `meeshy-database` et `/opt/meeshy/production/.env`, seulement après le feu vert du porteur. Les
 * bases sont authentifiées : le compte `ops` s'authentifie depuis l'environnement, jamais sur la ligne de commande
 * (même forme que `ops/bin/meeshy-nightly-backup.sh`) :
 *   cd /opt/meeshy/staging
 *   export P_OPS="$(grep -E '^MONGO_OPS_PASSWORD=' .env | tail -1 | cut -d= -f2- | sed -E 's/^"(.*)"$/\1/')"
 *   A='db.getSiblingDB("admin").auth("ops", process.env.P_OPS);'
 *   F=migrations/2026-12-01-game-sparks-group-challenge-indexes.mongodb.js
 *   { echo "$A"; cat "$F"; } | docker exec -i -e P_OPS -e DRY_RUN=1 meeshy-database-staging mongosh meeshy --quiet
 *   { echo "$A"; cat "$F"; } | docker exec -i -e P_OPS meeshy-database-staging mongosh meeshy --quiet
 *   docker exec -e P_OPS meeshy-database-staging mongosh meeshy --quiet --eval "$A
 *     ['GameSparksDay', 'GameGroupChallenge', 'GameGroupChallengePart'].forEach((c) => printjson(db.getCollection(c).getIndexes()))"
 */

const dryRun = process.env.DRY_RUN === '1';

const specs = [
  { collection: 'GameSparksDay', name: 'GameSparksDay_day_key', key: { day: 1 } },
  { collection: 'GameGroupChallenge', name: 'GameGroupChallenge_conversationId_weekKey_key', key: { conversationId: 1, weekKey: 1 } },
  { collection: 'GameGroupChallengePart', name: 'GameGroupChallengePart_challengeId_userId_key', key: { challengeId: 1, userId: 1 } },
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

const report = { collections: [], created: [], present: [], blocked: [] };
const collections = db.getCollectionNames();

const commandError = (command) => {
  try {
    const result = db.runCommand(command);
    return result && result.ok === 1 ? null : (result && result.errmsg) || 'commande refusée';
  } catch (error) {
    return error.message;
  }
};

const createdOrError = (spec) => {
  try {
    db.getCollection(spec.collection).createIndex(spec.key, { name: spec.name, unique: true });
    return null;
  } catch (error) {
    return error.message;
  }
};

const convertInPlace = (spec, match) => {
  const label = `${spec.collection}.${match.name}`;
  if (!dryRun) {
    const lockError = commandError({ collMod: spec.collection, index: { keyPattern: spec.key, prepareUnique: true } });
    if (lockError) return report.blocked.push(`${label} — verrou prepareUnique refusé : ${lockError}`);
  }
  const groups = duplicateGroups(spec.collection, spec.key);
  if (groups > 0) return report.blocked.push(`${label} — ${groups} groupe(s) en doublon`);
  if (!dryRun) {
    const convertError = commandError({ collMod: spec.collection, index: { keyPattern: spec.key, unique: true } });
    if (convertError) return report.blocked.push(`${label} — conversion en unique refusée : ${convertError}`);
  }
  return report.created.push(`${label} (converti en unique, en place)`);
};

for (const spec of specs) {
  const exists = collections.includes(spec.collection);

  if (!exists) {
    const createError = dryRun ? null : commandError({ create: spec.collection });
    if (createError) {
      report.blocked.push(`${spec.collection} — création de la collection refusée : ${createError}`);
      continue;
    }
    report.collections.push(spec.collection);
  }

  const existing = exists ? db.getCollection(spec.collection).getIndexes() : [];
  const match = existing.find((index) => sameKey(index.key, spec.key));

  if (match && match.unique) {
    report.present.push(`${spec.collection}.${match.name}`);
    continue;
  }

  if (match) {
    convertInPlace(spec, match);
    continue;
  }

  if (exists) {
    const groups = duplicateGroups(spec.collection, spec.key);
    if (groups > 0) {
      report.blocked.push(`${spec.collection}.${spec.name} — ${groups} groupe(s) en doublon`);
      continue;
    }
  }

  // Un doublon glissé entre le comptage et la création fait lever `createIndex` (E11000) : il se SIGNALE comme les
  // autres blocages, et le rapport s'imprime toujours (#17232).
  const createError = dryRun ? null : createdOrError(spec);
  if (createError) {
    report.blocked.push(`${spec.collection}.${spec.name} — création refusée : ${createError}`);
    continue;
  }
  report.created.push(`${spec.collection}.${spec.name}`);
}

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Uniques des Étincelles et des défis de groupe =====');
print(`Collections créées vides (${report.collections.length}) :`);
report.collections.forEach((line) => print(`  + ${line}`));
print(`Index créés (${report.created.length}) :`);
report.created.forEach((line) => print(`  + ${line}`));
print(`Déjà présents (${report.present.length}) :`);
report.present.forEach((line) => print(`  = ${line}`));
print(`Bloqués (${report.blocked.length}) :`);
report.blocked.forEach((line) => print(`  ! ${line}`));
if (report.blocked.length > 0) quit(2);
