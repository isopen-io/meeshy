/**
 * Migration MongoDB — remet les compteurs de réactions d'accord avec les réactions qu'ils comptent (#26455).
 *
 * ## L'anomalie
 *
 * `reactionSummary` et `reactionCount` d'un post, d'un commentaire et d'un message (et `likeCount` des deux
 * premiers) recopient ce que disent les lignes `PostReaction`, `CommentReaction` et `Reaction`. Jusqu'à #26455, le
 * recomptage suivait l'écriture de la ligne dans une transaction qu'une autre écriture du même contenu pouvait
 * annuler : la ligne restait, le compteur non. Depuis, chaque geste déplace le compteur de ce qu'il a écrit ou
 * effacé ; rien ne le recompte plus, donc un compteur déjà faux le reste. Ce script le recompte, une fois.
 *
 * ## La règle
 *
 * Les LIGNES font foi : `reactionSummary` = leur nombre par emoji, `reactionCount` (et `likeCount`) = leur total. Un
 * contenu sans aucune ligne repart à zéro. Un nom d'emoji qui commence par `$` n'entre dans aucun compte (Prisma ne
 * relirait pas le document) : ces lignes sont seulement DÉNOMBRÉES. `updatedAt` avance avec la réparation, comme avec
 * une réaction : les lectures par date (`/sync`, le relevé des stories) servent alors le compteur juste.
 *
 * ## Sous trafic
 *
 * Une réaction en cours d'écriture ressemble à un écart : son compte précède sa ligne, son retrait suit l'effacement.
 * Chaque écart est donc relu après SETTLE_MS ; seul un écart IDENTIQUE aux deux lectures est réparé, et l'écriture
 * exige que le compteur n'ait pas bougé depuis la seconde. Les autres sont comptés et laissés : rejouer le script.
 * À lancer APRÈS le déploiement de la passerelle qui porte #26455.
 *
 * Régime (celui de #9035, jamais `prisma db push`) :
 * - `DRY_RUN=1` compte, cite au plus vingt `_id` de contenus par collection, et n'écrit rien. Sans lui, le script écrit.
 * - Idempotent : un compteur juste n'est jamais réécrit.
 * - Retour arrière : la sauvegarde des trois collections de contenus, VÉRIFIÉE avant l'application.
 *
 * ⚠️ **Une migration de données de PRODUCTION attend le feu vert du porteur** (#9223), précédée d'une sauvegarde
 * VÉRIFIÉE. Staging d'abord, à blanc puis pour de vrai.
 *
 *   F=packages/shared/prisma/migrations/2026-12-25-reaction-counters-repair.mongodb.js
 *   B=/opt/meeshy/backups/2026-12-25-reaction-counters-repair
 *
 *   # staging — sauvegarde, à blanc, puis application
 *   ssh root@meeshy.me "mkdir -p $B && for c in Post PostComment Message; do docker exec meeshy-database-staging mongodump --db meeshy --collection \$c --archive --gzip > $B/staging-\$c.archive.gz; done"
 *   ssh root@meeshy.me "docker exec -i -e DRY_RUN=1 meeshy-database-staging mongosh meeshy --quiet" < $F
 *   ssh root@meeshy.me "docker exec -i meeshy-database-staging mongosh meeshy --quiet" < $F
 *
 *   # production — APRÈS feu vert du porteur, mêmes commandes contre `meeshy-database`
 */

const dryRun = process.env.DRY_RUN === '1';
const SETTLE_MS = 5000;
const BATCH = 500;
const CITED = 20;

const FAMILIES = [
  { content: 'Post', rows: 'PostReaction', key: 'postId', totals: ['reactionCount', 'likeCount'] },
  { content: 'PostComment', rows: 'CommentReaction', key: 'commentId', totals: ['reactionCount', 'likeCount'] },
  { content: 'Message', rows: 'Reaction', key: 'messageId', totals: ['reactionCount'] },
];

const countersOf = (family) => ['reactionSummary'].concat(family.totals);
const sortedPairs = (summary) => Object.keys(summary || {}).sort().map((emoji) => [emoji, Number(summary[emoji])]);
const signatureOf = (family, counters) =>
  JSON.stringify([sortedPairs(counters.reactionSummary)].concat(family.totals.map((field) => Number(counters[field] || 0))));

/** Ce que les lignes de ces contenus disent, par contenu. */
const truthsOf = (family, ids) => {
  const groups = db.getCollection(family.rows).aggregate([
    { $match: { [family.key]: { $in: ids } } },
    { $group: { _id: { content: '$' + family.key, emoji: '$emoji' }, n: { $sum: 1 } } },
  ]).toArray();
  const truths = new Map();
  for (const group of groups) {
    const emoji = String(group._id.emoji);
    if (emoji.startsWith('$')) continue;
    const id = String(group._id.content);
    const summary = truths.get(id) || {};
    summary[emoji] = NumberInt(Number(group.n));
    truths.set(id, summary);
  }
  return truths;
};

const countersFrom = (family, summary) => {
  const total = Object.keys(summary).reduce((sum, emoji) => sum + Number(summary[emoji]), 0);
  const counters = { reactionSummary: summary };
  for (const field of family.totals) counters[field] = NumberInt(total);
  return counters;
};

/** Les contenus dont un compteur contredit les lignes. */
const driftsAmong = (family, ids) => {
  const projection = Object.fromEntries(countersOf(family).map((field) => [field, 1]));
  const contents = db.getCollection(family.content).find({ _id: { $in: ids } }, projection).toArray();
  const truths = truthsOf(family, ids);
  return contents
    .map((seen) => ({ seen: seen, truth: countersFrom(family, truths.get(String(seen._id)) || {}) }))
    .map((pair) => ({ seen: pair.seen, truth: pair.truth, signature: signatureOf(family, pair.seen) + signatureOf(family, pair.truth) }))
    .filter((pair) => signatureOf(family, pair.seen) !== signatureOf(family, pair.truth));
};

const batchesOf = (list) => {
  const batches = [];
  for (let start = 0; start < list.length; start += BATCH) batches.push(list.slice(start, start + BATCH));
  return batches;
};

/** Tout contenu qui porte une ligne, puis tout contenu qui porte un compte. */
const candidateCursors = (family) => [
  db.getCollection(family.rows).aggregate([{ $group: { _id: '$' + family.key } }], { allowDiskUse: true }),
  db.getCollection(family.content).find(
    { $or: family.totals.map((field) => ({ [field]: { $gt: 0 } })).concat([{ reactionSummary: { $nin: [null, {}] } }]) },
    { _id: 1 },
  ),
];

const firstLook = (family) => {
  const drifts = new Map();
  for (const cursor of candidateCursors(family)) {
    let ids = [];
    while (cursor.hasNext()) {
      ids.push(cursor.next()._id);
      if (ids.length < BATCH && cursor.hasNext()) continue;
      for (const drift of driftsAmong(family, ids)) drifts.set(String(drift.seen._id), drift);
      ids = [];
    }
  }
  return drifts;
};

const repair = (family, drift) => {
  const unmoved = { _id: drift.seen._id };
  for (const field of countersOf(family)) unmoved[field] = { $eq: drift.seen[field] === undefined ? null : drift.seen[field] };
  const result = db.getCollection(family.content).updateOne(unmoved, { $set: Object.assign({}, drift.truth, { updatedAt: new Date() }) });
  return Number(result.modifiedCount || 0);
};

print(dryRun ? '===== Compteurs de réactions — À BLANC, rien n’est écrit =====' : '===== Compteurs de réactions — APPLICATION =====');

const looks = [];
for (const family of FAMILIES) looks.push({ family: family, drifts: firstLook(family) });
if (looks.some((look) => look.drifts.size > 0)) sleep(SETTLE_MS);

for (const look of looks) {
  const family = look.family;
  const settled = [];
  for (const ids of batchesOf(Array.from(look.drifts.values()).map((drift) => drift.seen._id))) {
    for (const drift of driftsAmong(family, ids)) {
      if (look.drifts.get(String(drift.seen._id)).signature === drift.signature) settled.push(drift);
    }
  }
  let repaired = 0;
  if (!dryRun) {
    for (const drift of settled) repaired = Number(repaired) + Number(repair(family, drift));
  }
  const cited = settled.slice(0, CITED).map((drift) => String(drift.seen._id)).join(', ');
  print(`${family.content} — compteurs faux : ${settled.length}${cited ? ` (${cited}${settled.length > CITED ? ', …' : ''})` : ''}`);
  print(`  en mouvement pendant le relevé, laissés : ${look.drifts.size - settled.length}`);
  print(`  réactions dont le nom n'est pas un emoji lisible : ${Number(db.getCollection(family.rows).countDocuments({ emoji: { $regex: '^\\$' } }))}`);
  if (!dryRun) print(`  réparés : ${repaired}`);
}
