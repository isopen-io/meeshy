/**
 * Migration MongoDB — remet le nombre de commentaires d'accord avec les commentaires qu'il compte (#26460).
 *
 * ## L'anomalie
 *
 * `Post.commentCount` et `PostComment.replyCount` montent à chaque commentaire et descendent à chaque retrait. Jusqu'à
 * #26460, plusieurs retraits simultanés du même commentaire décomptaient chacun le fil entier : le nombre affiché
 * restait trop bas, parfois négatif. Rien ne le recompte, donc un nombre déjà faux le reste. Ce script le recompte.
 *
 * ## La règle
 *
 * `commentCount` = les commentaires du post, réponses comprises, qui ne sont pas retirés ; `replyCount` = les réponses
 * directes qui ne le sont pas. « Pas retiré » se lit comme la passerelle le lit : `deletedAt` ABSENT (`{ isSet: false }`
 * chez Prisma). Un post ou un commentaire lui-même retiré n'est pas touché : personne ne lit plus son compte.
 * `updatedAt` avance avec la réparation, comme avec un commentaire.
 *
 * ## Sous trafic
 *
 * Un commentaire se compte juste après être né : pendant ce temps il ressemble à un écart. Chaque écart est donc relu
 * après SETTLE_MS ; seul un écart IDENTIQUE aux deux lectures est réparé, et l'écriture exige que le nombre n'ait pas
 * bougé depuis la seconde. Les autres sont dénombrés et laissés : rejouer le script.
 * À lancer APRÈS le déploiement de la passerelle qui porte #26460.
 *
 * Régime (celui de #9035, jamais `prisma db push`) :
 * - `DRY_RUN=1` compte, cite au plus vingt `_id` par famille, et n'écrit rien. Sans lui, le script écrit.
 * - Idempotent : un nombre juste n'est jamais réécrit.
 * - Retour arrière : la sauvegarde des deux collections, VÉRIFIÉE avant l'application.
 *
 * ⚠️ **Une migration de données de PRODUCTION attend le feu vert du porteur** (#9223), précédée d'une sauvegarde
 * VÉRIFIÉE. Staging d'abord, à blanc puis pour de vrai.
 *
 *   F=packages/shared/prisma/migrations/2026-12-25-comment-counts-repair.mongodb.js
 *   B=/opt/meeshy/backups/2026-12-25-comment-counts-repair
 *
 *   # staging — sauvegarde, à blanc, puis application
 *   ssh root@meeshy.me "mkdir -p $B && for c in Post PostComment; do docker exec meeshy-database-staging mongodump --db meeshy --collection \$c --archive --gzip > $B/staging-\$c.archive.gz; done"
 *   ssh root@meeshy.me "docker exec -i -e DRY_RUN=1 meeshy-database-staging mongosh meeshy --quiet" < $F
 *   ssh root@meeshy.me "docker exec -i meeshy-database-staging mongosh meeshy --quiet" < $F
 *
 *   # production — APRÈS feu vert du porteur, mêmes commandes contre `meeshy-database`
 */

const dryRun = process.env.DRY_RUN === '1';
const SETTLE_MS = 5000;
const BATCH = 500;
const CITED = 20;
const ALIVE = { deletedAt: { $exists: false } };

const FAMILIES = [
  { content: 'Post', field: 'commentCount', key: 'postId' },
  { content: 'PostComment', field: 'replyCount', key: 'parentId' },
];

/** Les contenus vivants dont le nombre contredit les commentaires. */
const driftsAmong = (family, ids) => {
  const contents = db.getCollection(family.content).find(Object.assign({ _id: { $in: ids } }, ALIVE), { [family.field]: 1 }).toArray();
  const groups = db.getCollection('PostComment').aggregate([
    { $match: Object.assign({ [family.key]: { $in: ids } }, ALIVE) },
    { $group: { _id: '$' + family.key, n: { $sum: 1 } } },
  ]).toArray();
  const truths = new Map(groups.map((group) => [String(group._id), Number(group.n)]));
  return contents
    .map((seen) => ({ id: seen._id, seen: seen[family.field], truth: truths.get(String(seen._id)) || 0 }))
    .filter((drift) => Number(drift.seen || 0) !== drift.truth);
};

const batchesOf = (list) => {
  const batches = [];
  for (let start = 0; start < list.length; start += BATCH) batches.push(list.slice(start, start + BATCH));
  return batches;
};

/** Tout contenu qui a un commentaire vivant, puis tout contenu qui annonce un nombre. */
const candidateCursors = (family) => [
  db.getCollection('PostComment').aggregate(
    [{ $match: Object.assign({ [family.key]: { $nin: [null] } }, ALIVE) }, { $group: { _id: '$' + family.key } }],
    { allowDiskUse: true },
  ),
  db.getCollection(family.content).find(Object.assign({ [family.field]: { $nin: [null, 0] } }, ALIVE), { _id: 1 }),
];

const firstLook = (family) => {
  const drifts = new Map();
  for (const cursor of candidateCursors(family)) {
    let ids = [];
    while (cursor.hasNext()) {
      ids.push(cursor.next()._id);
      if (ids.length < BATCH && cursor.hasNext()) continue;
      for (const drift of driftsAmong(family, ids)) drifts.set(String(drift.id), drift);
      ids = [];
    }
  }
  return drifts;
};

const repair = (family, drift) => {
  const unmoved = { _id: drift.id, [family.field]: { $eq: drift.seen === undefined ? null : drift.seen } };
  const result = db.getCollection(family.content).updateOne(unmoved, { $set: { [family.field]: NumberInt(drift.truth), updatedAt: new Date() } });
  return Number(result.modifiedCount || 0);
};

print(dryRun ? '===== Nombres de commentaires — À BLANC, rien n’est écrit =====' : '===== Nombres de commentaires — APPLICATION =====');

const looks = [];
for (const family of FAMILIES) looks.push({ family: family, drifts: firstLook(family) });
if (looks.some((look) => look.drifts.size > 0)) sleep(SETTLE_MS);

for (const look of looks) {
  const family = look.family;
  const settled = [];
  for (const ids of batchesOf(Array.from(look.drifts.values()).map((drift) => drift.id))) {
    for (const drift of driftsAmong(family, ids)) {
      const before = look.drifts.get(String(drift.id));
      if (Number(before.seen || 0) === Number(drift.seen || 0) && before.truth === drift.truth) settled.push(drift);
    }
  }
  let repaired = 0;
  if (!dryRun) {
    for (const drift of settled) repaired = Number(repaired) + Number(repair(family, drift));
  }
  const cited = settled.slice(0, CITED).map((drift) => String(drift.id)).join(', ');
  print(`${family.content}.${family.field} — nombres faux : ${settled.length}${cited ? ` (${cited}${settled.length > CITED ? ', …' : ''})` : ''}`);
  print(`  dont négatifs : ${settled.filter((drift) => Number(drift.seen || 0) < 0).length}`);
  print(`  en mouvement pendant le relevé, laissés : ${look.drifts.size - settled.length}`);
  if (!dryRun) print(`  réparés : ${repaired}`);
}
