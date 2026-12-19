/**
 * Migration MongoDB — les index de la bibliothèque de stickers PAR RÉFÉRENCE (#23143, #23150), sans
 * `prisma db push`.
 *
 * `UserSticker` :
 *   - `publicId` UNIQUE : l'identifiant opaque qu'un message cite ne désigne jamais deux stickers ;
 *   - `(userId, sourceKey)` UNIQUE : une source se range une fois PAR COMPTE, et `POST /stickers/resolve` la
 *     retrouve par cet index.
 * Les deux sont PARTIELS (`$exists: true`) : une ligne d'avant #23143 ne porte ni l'un ni l'autre, et
 * l'absence n'entre pas dans l'index. `$exists` plutôt qu'un `$type` : une égalité sur une valeur non nulle
 * implique la présence, si bien que la recherche par `publicId` seul (`UserStickerCitations.record`, la
 * lecture d'un tiers) se sert de l'index sans rien ajouter à sa requête. Le code n'écrit jamais ces champs à
 * `null`. Le connecteur MongoDB de Prisma ne sait pas déclarer un index partiel ; le schéma ne porte que des
 * `@@index` simples, et ces deux index-ci les remplacent (`Message.clientMessageId` suit la même méthode).
 *
 * `UserStickerCitation` (collection neuve) : `(stickerId, subject)` UNIQUE — une citation par sujet —, puis
 * `subject`, `conversationId` et `postId`, ce que la lecture d'un tiers interroge.
 *
 * Additive et idempotente : un index se reconnaît à sa CLÉ ; présent avec la bonne unicité, rien ne se passe.
 * Un index de même clé NON unique (un `db push` passé par là) est remplacé. Un doublon parmi les valeurs
 * indexées BLOQUE la création et se signale (code de sortie 2) ; rien n'est réécrit. Les colonnes étant
 * neuves, aucun doublon n'est attendu.
 *
 * Ordre : cette migration, PUIS le code, PUIS le rattrapage des identifiants
 * (`services/gateway/scripts/backfill-user-sticker-ids.ts`). Le staging en autonomie ; la production SEULEMENT
 * après le feu vert du porteur et une sauvegarde vérifiée.
 *
 * Retour arrière : rien n'est réécrit, seuls des index s'ajoutent. Les retirer suffit
 * (`db.UserSticker.dropIndex('UserSticker_publicId_key')`, `db.UserSticker.dropIndex('UserSticker_userId_sourceKey_key')`,
 * `db.UserStickerCitation.drop()` tant que la collection est vide).
 *
 * Exécution (DRY_RUN=1 pour simuler, staging d'abord) :
 *   docker exec -i -e DRY_RUN=1 meeshy-database-staging mongosh meeshy --quiet < 2026-12-11-user-sticker-library-identity.mongodb.js
 *   docker exec -i meeshy-database-staging mongosh meeshy --quiet < 2026-12-11-user-sticker-library-identity.mongodb.js
 */

const dryRun = process.env.DRY_RUN === '1';

const PRESENT = (field) => ({ [field]: { $exists: true } });

const specs = [
  { collection: 'UserSticker', name: 'UserSticker_publicId_key', key: { publicId: 1 }, unique: true, partialFilterExpression: PRESENT('publicId') },
  {
    collection: 'UserSticker',
    name: 'UserSticker_userId_sourceKey_key',
    key: { userId: 1, sourceKey: 1 },
    unique: true,
    partialFilterExpression: PRESENT('sourceKey'),
  },
  { collection: 'UserStickerCitation', name: 'UserStickerCitation_stickerId_subject_key', key: { stickerId: 1, subject: 1 }, unique: true },
  { collection: 'UserStickerCitation', name: 'UserStickerCitation_subject_idx', key: { subject: 1 } },
  { collection: 'UserStickerCitation', name: 'UserStickerCitation_conversationId_idx', key: { conversationId: 1 } },
  { collection: 'UserStickerCitation', name: 'UserStickerCitation_postId_idx', key: { postId: 1 } },
];

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sameFilter = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Les groupes de valeurs en double parmi les lignes que l'index couvrirait : un index partiel ne juge que celles-là. */
const duplicateGroups = (collection, key, partialFilterExpression) => {
  const id = Object.fromEntries(Object.keys(key).map((field) => [field, `$${field}`]));
  const [row] = db.getCollection(collection).aggregate([
    ...(partialFilterExpression ? [{ $match: partialFilterExpression }] : []),
    { $group: { _id: id, n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } },
    { $count: 'groups' },
  ]).toArray();
  return row ? row.groups : 0;
};

const report = { created: [], present: [], blocked: [] };
const collections = db.getCollectionNames();

for (const spec of specs) {
  const existing = collections.includes(spec.collection) ? db.getCollection(spec.collection).getIndexes() : [];
  const match = existing.find((index) => sameKey(index.key, spec.key));

  if (match && Boolean(match.unique) === Boolean(spec.unique) && sameFilter(match.partialFilterExpression, spec.partialFilterExpression)) {
    report.present.push(`${spec.collection}.${match.name}`);
    continue;
  }

  if (spec.unique && collections.includes(spec.collection)) {
    const groups = duplicateGroups(spec.collection, spec.key, spec.partialFilterExpression);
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
  report.created.push(`${spec.collection}.${spec.name}${match ? ` (remplace ${match.name})` : ''}`);
}

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Index de la bibliothèque de stickers =====');
print(`Créés (${report.created.length}) :`);
report.created.forEach((line) => print(`  + ${line}`));
print(`Déjà présents (${report.present.length})`);
print(`Bloqués par des doublons (${report.blocked.length}) :`);
report.blocked.forEach((line) => print(`  ! ${line}`));
if (report.blocked.length > 0) quit(2);
