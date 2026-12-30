/**
 * Migration MongoDB — une adhésion à une communauté n'existe qu'en UNE ligne par personne (#16696), sans
 * `prisma db push` (#9035).
 *
 * `CommunityMember` n'avait aucun index unique sur (communityId, userId) : deux entrées simultanées créaient deux
 * lignes, et un retrait n'atteignait que la première. Depuis `community-member-entry.ts`, la ligne créée porte un
 * identifiant dérivé de la paire, ce qui ferme la course ; restent les doublons d'AVANT, et l'index qui les interdit.
 *
 * Ce que le script fait, dans cet ordre :
 *   1. il MESURE les paires en double ;
 *   2. il garde UNE ligne par paire — l'active la plus ancienne, avec son rang et sa provenance ; aucune active :
 *      la plus ancienne ; même date : le plus petit _id — et supprime les autres ;
 *   3. il pose l'index UNIQUE (communityId, userId), PUIS retire l'index simple de même clé (#14227), devenu inutile.
 *      Dans cet ordre, aucune lecture ne perd son index, et un refus de l'unique laisse tout en place.
 *      (MongoDB 5.0 et suivants admettent un index simple et un unique de même clé ; la base est en 8.)
 *
 * Il ne nomme jamais une personne : des identifiants de LIGNE et des comptes seulement. Il signale à part les paires
 * où une ligne active supprimée portait un rang SUPÉRIEUR à celle gardée : à relire avant d'appliquer.
 *
 * À BLANC PAR DÉFAUT : rien ne s'écrit sans APPLY=1, et DRY_RUN=1 l'emporte sur APPLY=1. Sortie 2 si des doublons
 * restent. Idempotent. Le code marche avant comme après : l'ordre avec le déploiement est libre, et un ancien
 * serveur continue de marcher sur l'index (une course perdue y rend une erreur au lieu d'un doublon).
 *
 * STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), après une sauvegarde vérifiée :
 *   mongodump --db meeshy --collection CommunityMember
 * Retour arrière : dropIndex('CommunityMember_communityId_userId_key'), rejouer
 * 2026-11-19-community-member-lookup-indexes.mongodb.js, et restaurer les lignes supprimées depuis la sauvegarde.
 *
 *   docker exec -i meeshy-database mongosh meeshy --quiet < 2026-12-30-community-member-unique-pair.mongodb.js
 *   docker exec -i -e APPLY=1 meeshy-database mongosh meeshy --quiet < 2026-12-30-community-member-unique-pair.mongodb.js
 */

const apply = process.env.APPLY === '1' && process.env.DRY_RUN !== '1';
const COLLECTION = 'CommunityMember';
const PAIR = { communityId: 1, userId: 1 };
const UNIQUE_NAME = 'CommunityMember_communityId_userId_key';
const PLAIN_NAME = 'CommunityMember_communityId_userId_idx';
const RANKS = { admin: 3, moderator: 2, member: 1 };

const exists = db.getCollectionNames().includes(COLLECTION);
const members = db.getCollection(COLLECTION);

const isActive = (row) => row.isActive === true;
const timeOf = (row) => (row.joinedAt ? row.joinedAt.getTime() : Number.MAX_SAFE_INTEGER);
const rankOf = (row) => RANKS[row.role] ?? 0;
const keptFirst = (a, b) =>
  Number(isActive(b)) - Number(isActive(a)) || timeOf(a) - timeOf(b) || (String(a._id) < String(b._id) ? -1 : 1);

const duplicatedPairs = () =>
  members
    .aggregate([
      { $group: { _id: { communityId: '$communityId', userId: '$userId' }, lines: { $sum: 1 } } },
      { $match: { lines: { $gt: 1 } } },
    ])
    .toArray();

const isPairIndex = (index) => JSON.stringify(index.key) === JSON.stringify(PAIR);
const coversEveryRow = (index) => index.partialFilterExpression === undefined && index.sparse !== true && index.collation === undefined;

const report = { pairs: 0, removed: [], moved: 0, demoted: [], indexes: [], blocked: [] };

for (const { _id: pair } of exists ? duplicatedPairs() : []) {
  report.pairs += 1;
  const [kept, ...extra] = members.find({ communityId: pair.communityId, userId: pair.userId }).toArray().sort(keptFirst);
  if (extra.some((row) => isActive(row) && rankOf(row) > rankOf(kept))) report.demoted.push(String(kept._id));

  for (const row of extra) {
    if (!apply) {
      report.removed.push(String(row._id));
      continue;
    }
    // La ligne ne part que dans l'état où elle a été jugée : revenue active entre-temps, elle reste, et se rejuge.
    const judged = { _id: row._id, isActive: row.isActive === undefined ? { $exists: false } : row.isActive };
    if (members.deleteOne(judged).deletedCount === 1) report.removed.push(String(row._id));
    else report.moved += 1;
  }
}

const remaining = apply && exists ? duplicatedPairs().length : report.pairs;
const present = exists ? members.getIndexes().filter(isPairIndex) : [];
const unique = present.find((index) => index.unique === true && coversEveryRow(index));
const plain = present.find((index) => index.name === PLAIN_NAME && index.unique !== true);

const settleIndexes = () => {
  if (unique) report.indexes.push(`= ${unique.name}, déjà présent`);
  if (!unique) {
    if (apply) {
      try {
        members.createIndex(PAIR, { name: UNIQUE_NAME, unique: true });
      } catch (error) {
        report.blocked.push(`${UNIQUE_NAME} : ${error.message}`);
        return;
      }
    }
    report.indexes.push(`+ ${UNIQUE_NAME} (unique)`);
  }
  if (plain) {
    if (apply) members.dropIndex(PLAIN_NAME);
    report.indexes.push(`- ${PLAIN_NAME}`);
  }
};

if (apply && remaining > 0) report.blocked.push(`${UNIQUE_NAME} : ${remaining} paire(s) encore en double, relancer le script`);
else settleIndexes();

print(apply ? '===== Une ligne par personne et par communauté =====' : '===== À BLANC — rien n’est écrit =====');
print(`Paires en double : ${report.pairs}`);
print(`Lignes ${apply ? 'supprimées' : 'à supprimer'} (${report.removed.length}) :`);
report.removed.forEach((id) => print(`  - ${id}`));
print(`Lignes changées pendant le passage, laissées : ${report.moved}`);
print(`Rang supérieur porté par une ligne active en trop, à relire (${report.demoted.length}) :`);
report.demoted.forEach((id) => print(`  ! gardée : ${id}`));
print(`Index ${apply ? '' : 'prévus '}:`);
report.indexes.forEach((line) => print(`  ${line}`));
report.blocked.forEach((line) => print(`  ! bloqué — ${line}`));
print(`Paires encore en double : ${remaining}`);
if (remaining > 0 || report.blocked.length > 0) quit(2);
