/**
 * Migration MongoDB — la paire `isActive` + date d'une communauté et d'un membre dit la même chose (#21104).
 *
 * ## L'anomalie
 *
 * `CommunityMember` porte `isActive` + `leftAt`, `Community` porte `isActive` + `deletedAt`. Chaque écriture les
 * pose désormais ensemble (`services/gateway/src/services/community-activity-pair.ts`, gardée par le cliquet
 * `community-activity-pair-write-sweep.test.ts`) ; avant #21104, neuf sites recopiaient la paire à la main, et rien
 * ne dit qu'aucune ligne écrite autrement (script, console, ancien chemin) ne la contredit. L'étape suivante du plan
 * fait décider les LECTURES sur la date : une ligne contradictoire changerait alors de sens. Ce script les mesure,
 * puis les répare sur la colonne que toutes les lectures croient AUJOURD'HUI — `isActive` :
 *
 *   membre    `isActive: false`, `leftAt` nul ou absent   ⇒ `leftAt: joinedAt`   (borne basse : la vraie date est perdue)
 *   membre    `isActive: true`,  `leftAt` posé            ⇒ `leftAt: null`       (ce qu'écrit un retour)
 *   communauté `isActive: false`, `deletedAt` nul ou absent ⇒ `deletedAt: updatedAt` (la dernière écriture de la ligne)
 *   communauté `isActive: true`,  `deletedAt` posé          ⇒ `deletedAt: null`    (ce qu'écrit une réactivation)
 *
 * `isActive` n'est jamais réécrit : réactiver ou désactiver sur la foi d'une date reviendrait à rouvrir ou fermer un
 * accès par une réparation. Une ligne SANS `isActive` (ni `true` ni `false`) est seulement COMPTÉE : la décision de
 * ce qu'elle veut dire appartient à une issue, pas à ce script. Un membre inactif sans `joinedAt` est compté et
 * laissé tel quel (aucune date à poser).
 *
 * Régime (celui de #9035, jamais `prisma db push`) :
 * - À BLANC par défaut : compte, cite les `_id`, n'écrit rien. `APPLY=1` écrit.
 * - Chaque écriture répète le filtre de l'anomalie (`updateOne({ _id, ...filtre })`) : une ligne réécrite entre la
 *   lecture et la réparation n'est pas touchée. Idempotent : une ligne réparée ne reparaît dans aucun filtre.
 * - Le journal compte et cite des `_id` ; jamais un nom, jamais un identifiant de personne.
 *
 * ⚠️ **Une migration de données de PRODUCTION attend le feu vert du porteur** (#9223), précédée d'une sauvegarde
 * VÉRIFIÉE. Staging d'abord, à blanc puis pour de vrai.
 *
 *   F=packages/shared/prisma/migrations/2026-11-30-community-activity-pair-coherence.mongodb.js
 *   B=/opt/meeshy/backups/2026-11-30-community-activity-pair-coherence
 *
 *   # staging — sauvegarde, à blanc, puis application
 *   ssh root@meeshy.me "mkdir -p $B && for c in Community CommunityMember; do docker exec meeshy-database-staging mongodump --db meeshy --collection \$c --archive --gzip > $B/staging-\$c.archive.gz; done"
 *   ssh root@meeshy.me "docker exec -i meeshy-database-staging mongosh meeshy --quiet" < $F
 *   ssh root@meeshy.me "docker exec -i -e APPLY=1 meeshy-database-staging mongosh meeshy --quiet" < $F
 *
 *   # production — APRÈS feu vert du porteur, mêmes commandes contre `meeshy-database`
 */

const APPLY = process.env.APPLY === '1';
const CITED = 20;

const CHECKS = [
  {
    label: 'membre inactif sans date de départ',
    collection: 'CommunityMember',
    filter: { isActive: false, leftAt: null },
    repair: (row) => (row.joinedAt ? { leftAt: row.joinedAt } : null),
  },
  {
    label: 'membre actif avec une date de départ',
    collection: 'CommunityMember',
    filter: { isActive: true, leftAt: { $ne: null } },
    repair: () => ({ leftAt: null }),
  },
  {
    label: 'communauté inactive sans date de suppression',
    collection: 'Community',
    filter: { isActive: false, deletedAt: null },
    repair: (row) => {
      const at = row.updatedAt || row.createdAt;
      return at ? { deletedAt: at } : null;
    },
  },
  {
    label: 'communauté active avec une date de suppression',
    collection: 'Community',
    filter: { isActive: true, deletedAt: { $ne: null } },
    repair: () => ({ deletedAt: null }),
  },
];

const UNDECIDED = { isActive: { $nin: [true, false] } };

const merge = (a, b) => Object.assign({}, a, b);

print(APPLY ? '===== Paire isActive + date — APPLICATION =====' : '===== Paire isActive + date — À BLANC, rien n’est écrit =====');

let remaining = 0;
for (const check of CHECKS) {
  const coll = db.getCollection(check.collection);
  const rows = coll.find(check.filter).toArray();
  let repaired = 0;
  let unrepairable = 0;
  for (const row of rows) {
    const set = check.repair(row);
    if (set === null) {
      unrepairable = Number(unrepairable) + 1;
      continue;
    }
    if (!APPLY) continue;
    const result = coll.updateOne(merge({ _id: row._id }, check.filter), { $set: set });
    repaired = Number(repaired) + Number(result.modifiedCount || 0);
  }
  const cited = rows.slice(0, CITED).map((row) => String(row._id)).join(', ');
  print(`${check.collection} — ${check.label} : ${rows.length}${cited ? ` (${cited}${rows.length > CITED ? ', …' : ''})` : ''}`);
  if (unrepairable > 0) print(`  sans date à poser, laissées telles quelles : ${unrepairable}`);
  if (APPLY) {
    print(`  réparées : ${repaired}`);
    remaining = Number(remaining) + Number(coll.countDocuments(check.filter)) - Number(unrepairable);
  }
}

for (const collection of ['CommunityMember', 'Community']) {
  const undecided = db.getCollection(collection).countDocuments(UNDECIDED);
  print(`${collection} — sans isActive (comptées, jamais réécrites) : ${undecided}`);
}

if (APPLY) print(`Restant à réparer après application : ${remaining} (attendu : 0)`);
