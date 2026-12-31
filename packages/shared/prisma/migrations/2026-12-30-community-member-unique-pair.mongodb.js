/**
 * Migration MongoDB — une adhésion à une communauté n'existe qu'en UNE ligne par personne (#16696), sans
 * `prisma db push` (#9035).
 *
 * `CommunityMember` n'avait aucun index unique sur (communityId, userId) : deux entrées simultanées créaient deux
 * lignes, et un retrait n'atteignait que la première. Depuis `community-member-entry.ts`, la ligne créée porte un
 * identifiant dérivé de la paire, ce qui ferme la course ; restent les doublons d'AVANT, et l'index qui les interdit.
 *
 * Ce que le script fait, dans cet ordre :
 *   1. il MESURE les paires en double et juge chacune, avant la moindre écriture ;
 *   2. il garde UNE ligne par paire, telle quelle, et supprime les autres :
 *      - des lignes actives : celle au RANG le plus haut, puis la plus ancienne, puis le plus petit _id ;
 *      - aucune active : le départ le plus RÉCENT, et avant lui un départ sans date. `nobodyEnteredSince`
 *        (`community-join-request-lifecycle.ts`) s'en sert pour ne pas rouvrir une demande qui a déjà servi ;
 *   3. il pose l'index UNIQUE (communityId, userId), PUIS retire l'index simple de même clé (#14227), devenu inutile.
 *      Dans cet ordre, aucune lecture ne perd son index, et un refus de l'unique laisse tout en place.
 *      (MongoDB 5.0 et suivants admettent un index simple et un unique de même clé ; la base est en 8.)
 *
 * Des lignes actives de rangs différents dont un est inconnu ou absent ne se départagent pas : le script les nomme et
 * sort en 2 sans RIEN écrire, sur aucune paire. Il ne nomme jamais une personne : des identifiants de LIGNE seulement.
 *
 * À BLANC PAR DÉFAUT : rien ne s'écrit sans APPLY=1, et DRY_RUN=1 l'emporte sur APPLY=1. Sortie 2 si des doublons
 * restent, si une paire est à trancher, ou si la base est illisible : ce n'est jamais « 0 doublon, tout va bien ».
 * Idempotent. Le code marche avant comme après : l'ordre avec le déploiement est libre, et un ancien serveur continue
 * de marcher sur l'index (une course perdue y rend une erreur au lieu d'un doublon).
 *
 * STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), après une sauvegarde vérifiée :
 *   mongodump --db meeshy --collection CommunityMember
 * Retour arrière : dropIndex('CommunityMember_communityId_userId_key'), rejouer
 * 2026-11-19-community-member-lookup-indexes.mongodb.js, et restaurer les lignes supprimées depuis la sauvegarde.
 *
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-30-community-member-unique-pair.mongodb.js
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-30-community-member-unique-pair.mongodb.js APPLY=1
 */

const apply = process.env.APPLY === '1' && process.env.DRY_RUN !== '1';
const COLLECTION = 'CommunityMember';
const PAIR = { communityId: 1, userId: 1 };
const UNIQUE_NAME = 'CommunityMember_communityId_userId_key';
const PLAIN_NAME = 'CommunityMember_communityId_userId_idx';
const RANKS = { admin: 3, moderator: 2, member: 1 };

const isActive = (row) => row.isActive === true;
const timeOf = (date) => (date ? date.getTime() : Number.MAX_SAFE_INTEGER);
const rankOf = (row) => RANKS[row.role] ?? 0;
const byAge = (a, b) => timeOf(a.joinedAt) - timeOf(b.joinedAt) || (String(a._id) < String(b._id) ? -1 : 1);
const keptFirst = (a, b) =>
  Number(isActive(b)) - Number(isActive(a)) ||
  (isActive(a) ? rankOf(b) - rankOf(a) : timeOf(b.leftAt) - timeOf(a.leftAt)) ||
  byAge(a, b);

// Une ligne ne se garde et ne part que dans l'état où elle a été jugée : changée entre-temps, la paire se rejuge.
const as = (value) => (value === undefined ? { $exists: false } : value);
const asJudged = ({ _id, isActive: active, role, joinedAt, leftAt }) => ({
  _id,
  isActive: as(active),
  role: as(role),
  joinedAt: as(joinedAt),
  leftAt: as(leftAt),
});

// Une erreur de doublon cite les valeurs de la clé, donc une personne.
const messageOf = (error) => String(error.message).replace(/\s*dup key:[\s\S]*$/, '');

const isPairIndex = (index) => JSON.stringify(index.key) === JSON.stringify(PAIR);
const coversEveryRow = (index) => index.partialFilterExpression === undefined && index.sparse !== true && index.collation === undefined;

// Aucune ligne ne commence par un point : sur l'entrée standard, mongosh y lit une commande et ignore la suite.
const duplicatedPairs = (members) => {
  const byPair = { $group: { _id: { communityId: '$communityId', userId: '$userId' }, lines: { $sum: 1 } } };
  return members.aggregate([byPair, { $match: { lines: { $gt: 1 } } }]).toArray();
};

const judge = (members) => {
  const judged = [];
  for (const { _id: pair } of duplicatedPairs(members)) {
    const rows = members.find({ communityId: pair.communityId, userId: pair.userId }).toArray().sort(keptFirst);
    const active = rows.filter(isActive);
    const differ = new Set(active.map((row) => row.role)).size > 1;
    judged.push({ kept: rows[0], extra: rows.slice(1), active, differ, undecidable: differ && active.some((row) => rankOf(row) === 0) });
  }
  return judged;
};

const settleIndexes = (members, report) => {
  const present = members.getIndexes().filter(isPairIndex);
  const unique = present.find((index) => index.unique === true && coversEveryRow(index));
  if (unique) report.indexes.push(`= ${unique.name}, déjà présent`);
  if (!unique) {
    if (apply) {
      try {
        members.createIndex(PAIR, { name: UNIQUE_NAME, unique: true });
      } catch (error) {
        report.blocked.push(`${UNIQUE_NAME} : ${messageOf(error)}`);
        return;
      }
    }
    report.indexes.push(`+ ${UNIQUE_NAME} (unique)`);
  }
  if (present.some((index) => index.name === PLAIN_NAME && index.unique !== true)) {
    if (apply) members.dropIndex(PLAIN_NAME);
    report.indexes.push(`- ${PLAIN_NAME}`);
  }
};

const play = () => {
  const collections = db.getCollectionNames();
  if (collections.length === 0) {
    print('ILLISIBLE : la base ne rend aucune collection (accès refusé ou mauvais nom). Rien n’a été fait.');
    return 2;
  }

  const exists = collections.includes(COLLECTION);
  const members = db.getCollection(COLLECTION);
  const judged = exists ? judge(members) : [];
  const undecidable = judged.filter((pair) => pair.undecidable);
  if (undecidable.length > 0) {
    print(`Rangs actifs qui ne se comparent pas, à trancher à la main (${undecidable.length}). Rien n’a été écrit.`);
    undecidable.forEach(({ active }) => print(`  ! ${active.map((row) => `${row._id} : ${row.role ?? 'sans rang'}`).join(' · ')}`));
    return 2;
  }

  const report = { removed: [], moved: 0, indexes: [], blocked: [] };
  for (const { kept, extra } of judged) {
    if (apply && !members.findOne(asJudged(kept))) {
      report.moved += 1;
      continue;
    }
    for (const row of extra) {
      if (!apply || members.deleteOne(asJudged(row)).deletedCount === 1) report.removed.push(String(row._id));
      else report.moved += 1;
    }
  }

  const remaining = apply && exists ? duplicatedPairs(members).length : judged.length;
  if (apply && remaining > 0) report.blocked.push(`${UNIQUE_NAME} : ${remaining} paire(s) encore en double, relancer le script`);
  else if (exists) settleIndexes(members, report);
  else report.indexes.push(`${COLLECTION} absente : rien à indexer`);

  const promoted = judged.filter(({ differ }) => differ);
  print(apply ? '===== Une ligne par personne et par communauté =====' : '===== À BLANC — rien n’est écrit =====');
  print(`Paires en double : ${judged.length}`);
  print(`Lignes ${apply ? 'supprimées' : 'à supprimer'} (${report.removed.length}) :`);
  report.removed.forEach((id) => print(`  - ${id}`));
  print(`Lignes changées pendant le passage, laissées : ${report.moved}`);
  print(`Rangs différents entre lignes actives, le plus haut est gardé (${promoted.length}) :`);
  promoted.forEach(({ kept }) => print(`  = ${kept._id} : ${kept.role}`));
  print(`Index ${apply ? '' : 'prévus '}:`);
  report.indexes.forEach((line) => print(`  ${line}`));
  report.blocked.forEach((line) => print(`  ! bloqué — ${line}`));
  print(`Paires encore en double : ${remaining}`);
  return remaining > 0 || report.blocked.length > 0 ? 2 : 0;
};

// Lu sur l'entrée standard, mongosh continue après une erreur et sort en 0 : c'est ici que l'échec devient une sortie.
// `return play()` ne serait pas attendu dans le `try` : l'erreur passerait à côté du `catch`. D'où la variable.
const verdict = (() => {
  try {
    const done = play();
    return done;
  } catch (error) {
    print(`ILLISIBLE : ${messageOf(error)}. Le script s’est arrêté là, son compte rendu n’existe pas.`);
    return 2;
  }
})();
if (verdict !== 0) quit(verdict);
