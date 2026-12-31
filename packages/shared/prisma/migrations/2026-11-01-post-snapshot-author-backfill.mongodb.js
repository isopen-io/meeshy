/**
 * Migration MongoDB — rattrape `Post.snapshotAuthorId` sur les copies EXISTANTES d'un contenu éphémère (#14247).
 *
 * `repostPost` copie le contenu d'une source éphémère (STORY, STATUS) dans la republication ; le balayage des stories
 * expirées détache ensuite `repostOfId`. Depuis #14247, la copie écrit l'auteur d'ORIGINE (`snapshotAuthorId`) et la
 * garde de blocage le lit. Les copies créées AVANT ne l'ont pas : tant qu'elles sont encore reliées à leur source, on le
 * rattrape ici (l'auteur d'origine de la source, ou à défaut son auteur). Une copie déjà détachée n'a plus de trace :
 * elle reste jugée sur son seul auteur.
 *
 * À REJOUER après le lot #7422 de décembre 2026 : jusque-là, republier par le composeur (`POST /posts` avec
 * `repostOfId`) n'écrivait pas `snapshotAuthorId`. Les mêmes règles rattrapent ces lignes ; `DRY_RUN=1` les compte.
 *
 * Elle rattrape aussi `audienceAuthorId` (#7422), l'auteur de l'AUDIENCE reprise : celui de la source IMMÉDIATE, et non
 * celui de l'œuvre. Bob qui republie la republication qu'Alice a faite de son humeur retrouve son œuvre, mais sous les
 * choisis d'Alice. Une source à soi transmet l'auteur d'audience qu'elle porte ; si elle ne le porte plus, rien ne
 * s'écrit et la copie reste « choisie par un autre ».
 *
 * Règles :
 * - ne touche QUE les posts dont `repostOfId` vise une source STORY ou STATUS et dont l'un des deux champs est absent ou
 *   nul — jamais une valeur posée ; rejouer n'écrit plus rien : idempotente ;
 * - écrit la valeur BSON de l'auteur telle quelle (ObjectId, comme `@db.ObjectId`) ;
 * - parcourt par `_id` croissant, par lots, sans charger la collection.
 *
 * À JOUER SUR LE STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), sauvegarde vérifiée d'abord.
 *
 * Exécution (DRY_RUN=1 pour simuler, rien n'est écrit) :
 *   docker exec -i -e DRY_RUN=1 meeshy-database mongosh meeshy --quiet < 2026-11-01-post-snapshot-author-backfill.mongodb.js
 *   docker exec -i meeshy-database mongosh meeshy --quiet < 2026-11-01-post-snapshot-author-backfill.mongodb.js
 */

const dryRun = process.env.DRY_RUN === '1';
const BATCH = 500;
const EPHEMERAL = ['STORY', 'STATUS'];
const posts = db.getCollection('Post');

const absent = (field) => [{ [field]: null }, { [field]: { $exists: false } }];
const missing = { $or: [...absent('snapshotAuthorId'), ...absent('audienceAuthorId')] };

let last = null;
let scanned = 0;
let filled = 0;
let audienceFilled = 0;
// Auteurs d'audience résolus par CE passage : une simulation n'écrit rien, une copie suivante doit pourtant les lire.
const audienceOf = new Map();

for (;;) {
  const filter = { repostOfId: { $ne: null }, ...missing, ...(last === null ? {} : { _id: { $gt: last } }) };
  const copies = posts.find(filter, { _id: 1, authorId: 1, repostOfId: 1, snapshotAuthorId: 1, audienceAuthorId: 1 }).sort({ _id: 1 }).limit(BATCH).toArray();
  if (copies.length === 0) break;
  last = copies[copies.length - 1]._id;
  scanned += copies.length;

  const sources = posts
    .find({ _id: { $in: copies.map((copy) => copy.repostOfId) }, type: { $in: EPHEMERAL } }, { _id: 1, authorId: 1, repostOfId: 1, originalRepostOfId: 1, snapshotAuthorId: 1, audienceAuthorId: 1 })
    .toArray();
  const sourceOf = new Map(sources.map((source) => [String(source._id), source]));
  const originOf = new Map(sources.map((source) => [String(source._id), source.snapshotAuthorId || source.authorId]));

  // Une copie du lot peut republier une copie du même lot, écrite avant elle :
  // la chaîne remonte à l'auteur d'origine, jamais au relayeur.
  for (const copy of copies) {
    const origin = originOf.get(String(copy.repostOfId));
    if (!origin) continue;
    if (!copy.snapshotAuthorId) {
      if (originOf.has(String(copy._id))) originOf.set(String(copy._id), origin);
      if (!dryRun) posts.updateOne({ _id: copy._id, $or: absent('snapshotAuthorId') }, { $set: { snapshotAuthorId: origin } });
      filled += 1;
    }

    const source = sourceOf.get(String(copy.repostOfId));
    const ownSource = String(source.authorId) === String(copy.authorId);
    const originalSource = !source.repostOfId && !source.originalRepostOfId && !source.snapshotAuthorId && !source.audienceAuthorId;
    const audience = !ownSource || originalSource ? source.authorId : source.audienceAuthorId || audienceOf.get(String(source._id));
    if (copy.audienceAuthorId || !audience) continue;
    audienceOf.set(String(copy._id), audience);
    if (!dryRun) posts.updateOne({ _id: copy._id, $or: absent('audienceAuthorId') }, { $set: { audienceAuthorId: audience } });
    audienceFilled += 1;
  }
}

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Auteur d’origine des copies éphémères =====');
print(`Republications examinées : ${scanned}`);
print(`Copies d’une source éphémère rattrapées : ${filled}`);
print(`Auteurs d’audience posés : ${audienceFilled}`);
