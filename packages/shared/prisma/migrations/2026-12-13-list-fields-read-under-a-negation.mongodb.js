/**
 * Migration MongoDB — pose la liste VIDE là où la clé MANQUE, sur les listes
 * qu'une négation de production interroge (#23627).
 *
 * ## L'anomalie
 *
 * Sur MongoDB, Prisma écarte de toute négation le document dont la clé n'existe
 * pas — `NOT`, `not`, `notIn`, sur un scalaire comme sur une liste (mesuré
 * contre `mongo:8` avec le vrai client, #8309). La garde
 * `services/gateway/src/__tests__/negated-filter-on-absent-field-guard.test.ts`
 * l'interdit depuis, et absolvait une liste dès qu'elle portait `@default([])`.
 *
 * **Cette absolution est une prémisse, et la production l'a mesurée fausse** :
 * `@default([])` pose la liste vide sur les lignes NEUVES, et rien sur celles
 * qui PRÉCÈDENT la colonne — 796 des 1 214 `CallSession` n'avaient pas
 * `invitedUserIds` malgré son défaut (#22268). Le schéma l'écrit lui-même d'une
 * autre liste : `GameSeason.creditedSteps` est « absent d'une saison d'avant le
 * sceau ».
 *
 * ## Le remède, et pourquoi c'est celui-là
 *
 *   clé ABSENTE ⇒ `$set: { <liste>: [] }`
 *
 * Il n'existe **aucun remède au niveau de la clause** : `isSet` n'existe pas sur
 * une liste scalaire, `equals: []` n'apparie que la liste PRÉSENTE et vide, et
 * `isEmpty` devient un `$size` que MongoDB REFUSE quand la clé manque (#23626 —
 * le nettoyage journalier levait chaque nuit pour cette raison). La garde le dit
 * depuis l'origine : le défaut, et la migration qui le pose sur l'existant, sont
 * le seul remède typé. Ceci est cette migration.
 *
 * Écrire `[]` ne change RIEN de ce qu'une ligne SIGNIFIE : le code qui lit ces
 * listes les lit déjà `?? []` (`postVisibility`, `SeasonService`,
 * `callHistoryList`). Il change ce qu'une NÉGATION en dit — c'est tout l'objet.
 *
 * ## Les trois listes, et pourquoi ces trois-là
 *
 * La portée est exactement « les listes qu'une négation de PRODUCTION
 * interroge », relevée par la garde ci-dessus (balayage de
 * `services/gateway/src` ; `services/agent/src` ne porte aucune clause `NOT:`,
 * mesuré le 2026-12-13) :
 *
 * - `Post.visibilityUserIds` — le FIL. `{ visibility: 'EXCEPT', NOT: {
 *   visibilityUserIds: { has: lecteur } } }` fait disparaître du fil une
 *   publication « tous mes amis SAUF personne », que la lecture unitaire
 *   (`canViewPost`) admet pourtant : la liste et la fiche se contredisent.
 * - `GameSeason.claimedSteps` — la RÉCOMPENSE. Le défaut est fermé en code par
 *   `SeasonService.claimStepOnAbsentList`, qui lit puis écrit la liste entière
 *   en transaction ; ce `$set` retire la reprise du chemin nominal.
 * - `CallRecording.consentedUserIds` — le CONSENTEMENT. Le défaut y est déjà
 *   compensé par `addConsent` (relecture positive puis écriture
 *   inconditionnelle) ; ce `$set` retire la seconde requête du chemin nominal.
 *
 * `CallSession.invitedUserIds` n'y est PAS, et c'est une décision : l'exclusion
 * de l'absence y est le verdict JUSTE (#22268 — une session sans liste est un
 * appel en duo, servi par l'autre branche du `OR`). Le `$set` y serait neutre
 * mais écrirait 796 lignes pour aucun changement de comportement.
 *
 * Régime (celui de #9035, jamais `prisma db push`) :
 * - À BLANC par défaut : compte ce qui serait réparé, n'écrit rien. `APPLY=1`
 *   écrit.
 * - Lots bornés (`BATCH_SIZE`, 500 par défaut, 5000 au plus), par `_id`
 *   croissant.
 * - Idempotent : une ligne réparée porte la clé, donc ne reparaît pas dans le
 *   filtre `$exists: false` ; une seconde exécution en trouve 0.
 * - Aucun champ `Int` n'est écrit (pas de piège `Long`) ; les compteurs passent
 *   par `Number()` avant toute addition.
 * - Le journal compte et cite des `_id` ; jamais un nom, jamais un contenu.
 *
 * ⚠️ **Une migration de données de PRODUCTION attend le feu vert du porteur**
 * (directive 2026-10-03, #9223), chacune précédée d'une sauvegarde VÉRIFIÉE.
 * Staging d'abord, à blanc puis pour de vrai. La passe à blanc est aussi la
 * MESURE : c'est elle qui dit si ces collections portent des lignes d'avant
 * leur colonne, ce qu'aucune lecture de source ne peut dire.
 *
 *   F=packages/shared/prisma/migrations/2026-12-13-list-fields-read-under-a-negation.mongodb.js
 *   B=/opt/meeshy/backups/2026-12-13-list-fields-read-under-a-negation
 *
 *   # staging — sauvegarde, à blanc, puis application
 *   ssh root@meeshy.me "mkdir -p $B && for c in Post GameSeason CallRecording; do docker exec meeshy-database-staging mongodump --db meeshy --collection \$c --archive --gzip > $B/staging-\$c.archive.gz; done"
 *   ssh root@meeshy.me "docker exec -i meeshy-database-staging mongosh meeshy --quiet" < $F
 *   ssh root@meeshy.me "docker exec -i -e APPLY=1 meeshy-database-staging mongosh meeshy --quiet" < $F
 *
 *   # production — APRÈS feu vert du porteur
 *   ssh root@meeshy.me "for c in Post GameSeason CallRecording; do docker exec meeshy-database mongodump --db meeshy --collection \$c --archive --gzip > $B/prod-\$c.archive.gz; done"
 *   ssh root@meeshy.me "docker exec -i meeshy-database mongosh meeshy --quiet" < $F
 *   ssh root@meeshy.me "docker exec -i -e APPLY=1 meeshy-database mongosh meeshy --quiet" < $F
 */

const APPLY = process.env.APPLY === '1';
const BATCH_SIZE = Math.min(Number(process.env.BATCH_SIZE || 500) || 500, 5000);

/**
 * Chaque entrée dit sa collection, sa liste, et la LECTURE que l'absence
 * dégrade — jamais seulement le nom du champ. Une portée est une affirmation.
 */
const TARGETS = [
  { collection: 'Post', field: 'visibilityUserIds', reads: 'le fil (buildPostVisibilityOrFilter, branche EXCEPT)' },
  { collection: 'GameSeason', field: 'claimedSteps', reads: 'la réclamation d’une étape (SeasonService.claim)' },
  { collection: 'CallRecording', field: 'consentedUserIds', reads: 'l’accord d’enregistrement (addConsent)' },
];

function repair(target) {
  const coll = db.getCollection(target.collection);
  const filter = {};
  filter[target.field] = { $exists: false };
  const label = `${target.collection}.${target.field}`;

  const total = coll.countDocuments(filter);
  print(`[listes-absentes] ${label} — lignes sans la clé : ${total} (lue par ${target.reads})`);
  if (total === 0) return { label, seen: 0, written: 0 };

  let lastId = null;
  let seen = 0;
  let written = 0;

  for (;;) {
    const query = lastId === null ? filter : Object.assign({}, filter, { _id: { $gt: lastId } });
    const batch = coll.find(query, { _id: 1 }).sort({ _id: 1 }).limit(BATCH_SIZE).toArray();
    if (batch.length === 0) break;

    for (const row of batch) {
      lastId = row._id;
      seen = Number(seen) + 1;
      if (!APPLY) {
        written = Number(written) + 1;
        continue;
      }
      const update = { $set: {} };
      update.$set[target.field] = [];
      const result = coll.updateOne(Object.assign({ _id: row._id }, filter), update);
      written = Number(written) + Number(result.modifiedCount || 0);
    }

    print(`[listes-absentes] ${label} — parcourues ${seen}/${total}…`);
  }

  if (APPLY) {
    const left = coll.countDocuments(filter);
    print(`[listes-absentes] ${label} — restant après application : ${left} (attendu : 0)`);
  }
  return { label, seen, written };
}

function main() {
  print(`[listes-absentes] mode ${APPLY ? 'APPLY' : 'À BLANC'} — ${TARGETS.length} listes`);
  const done = TARGETS.map(repair);
  for (const r of done) {
    print(`[listes-absentes] ${r.label} — parcourues ${r.seen}, écrites ${r.written}${APPLY ? '' : ' (à blanc : rien écrit)'}`);
  }
  print('[listes-absentes] terminé.');
}

main();
