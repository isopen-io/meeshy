/**
 * Migration MongoDB — les index des demandes de traduction qui durent du réglage
 * des langues traduites par défaut (#26312) et des compteurs de qualité (#26319), sans `prisma db push` (#9035).
 *
 * Collections NEUVES : aucune donnée existante n'est lue ni modifiée, aucun backfill.
 *
 * - TranslationRequest (requesterId, key) UNIQUE — l'arbitre de « redemander ne
 *   relance rien » : le service crée d'abord et ne relit que sur la violation
 *   d'unicité. Sans lui, deux demandes simultanées lanceraient deux tâches.
 * - TranslationRequest (requesterId, updatedAt) — ce qu'une app relit à son retour,
 *   et l'effacement avec le compte.
 * - TranslationRequest (state, updatedAt) — la reprise des demandes ouvertes.
 * - TranslationRequest (updatedAt) — l'oubli après sept jours.
 * - TranslationDisplayConfig (key) UNIQUE — un seul document de réglage.
 * - TranslationPairDay (jour, paire, moteur, type) UNIQUE — une ligne de compteurs par
 *   jour et par paire (#26319), que deux écritures simultanées ne dédoublent pas.
 *
 * Même forme et mêmes règles que `2026-10-10-shared-translation-indexes.mongodb.js` :
 * un index se reconnaît à sa CLÉ, rien ne se passe s'il existe, un unique bloqué par
 * des doublons est SIGNALÉ, jamais forcé. Idempotente.
 *
 * À JOUER SUR LE STAGING D'ABORD, avant que la passerelle qui sert les routes ne
 * reçoive du trafic ; en production, avec le feu vert du porteur (#9223), sauvegarde
 * vérifiée d'abord.
 *
 * Exécution (DRY_RUN=1 pour simuler) :
 *   docker exec -i -e DRY_RUN=1 meeshy-database-staging mongosh meeshy --quiet < 2026-12-24-translation-request-indexes.mongodb.js
 *   docker exec -i meeshy-database-staging mongosh meeshy --quiet < 2026-12-24-translation-request-indexes.mongodb.js
 * En production, le même avec `meeshy-database` à la place de `meeshy-database-staging`.
 */

const dryRun = process.env.DRY_RUN === '1';

const specs = [
  { collection: 'TranslationRequest', name: 'TranslationRequest_requesterId_key_key', key: { requesterId: 1, key: 1 }, unique: true },
  { collection: 'TranslationRequest', name: 'TranslationRequest_requesterId_updatedAt_idx', key: { requesterId: 1, updatedAt: 1 } },
  { collection: 'TranslationRequest', name: 'TranslationRequest_state_updatedAt_idx', key: { state: 1, updatedAt: 1 } },
  { collection: 'TranslationRequest', name: 'TranslationRequest_updatedAt_idx', key: { updatedAt: 1 } },
  { collection: 'TranslationDisplayConfig', name: 'TranslationDisplayConfig_key_key', key: { key: 1 }, unique: true },
  {
    collection: 'TranslationPairDay',
    name: 'TranslationPairDay_day_sourceLanguage_targetLanguage_engine_kind_key',
    key: { day: 1, sourceLanguage: 1, targetLanguage: 1, engine: 1, kind: 1 },
    unique: true,
  },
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

  if (spec.unique && collections.includes(spec.collection)) {
    const groups = duplicateGroups(spec.collection, spec.key);
    if (groups > 0) {
      report.blocked.push(`${spec.collection}.${spec.name} — ${groups} groupe(s) en doublon`);
      continue;
    }
  }

  const options = { name: spec.name };
  if (spec.unique) options.unique = true;

  if (!dryRun) {
    if (match) db.getCollection(spec.collection).dropIndex(match.name);
    db.getCollection(spec.collection).createIndex(spec.key, options);
  }
  report.created.push(`${spec.collection}.${spec.name}${match ? ` (remplace ${match.name}, non unique)` : ''}`);
}

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Index des demandes de traduction =====');
print(`Créés (${report.created.length}) :`);
report.created.forEach((line) => print(`  + ${line}`));
print(`Déjà présents (${report.present.length})`);
report.present.forEach((line) => print(`  = ${line}`));
print(`Bloqués par des doublons (${report.blocked.length}) :`);
report.blocked.forEach((line) => print(`  ! ${line}`));
if (report.blocked.length > 0) quit(2);
