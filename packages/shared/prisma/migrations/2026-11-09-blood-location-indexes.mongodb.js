/**
 * Migration MongoDB — les index de la position du Sang (#13937), sans `prisma db push` (#9035).
 *
 * Deux collections NEUVES (aucune donnée existante n'est lue ni modifiée). Prisma ne sait pas déclarer
 * un index TTL : l'historique de 30 jours ne s'expire que par ces index.
 * - BloodLocationPoint (expiresAt) TTL 0 — le point disparaît à `expiresAt`, 30 jours après sa prise ;
 * - BloodLocationConsultation (expiresAt) TTL 0 — le journal des consultations, 30 jours.
 * Les index (ownerId, recordedAt) et (observedId, consultedAt) sont ceux du schéma Prisma, posés ici aussi
 * pour qu'une base sans `db push` serve les lectures par compte.
 *
 * Même forme et mêmes règles que `2026-10-31-relation-feature-setting-indexes.mongodb.js` : un index se reconnaît à
 * sa CLÉ ; rien ne se passe s'il existe. Idempotente.
 *
 * Une collection ABSENTE (personne n'a encore écrit de position) n'a pas d'index à lire : `getIndexes()` y lève
 * `NamespaceNotFound` (bascule du 2026-11-14, #18462). Le script ne la lit donc pas, et `createIndex` la crée avec son
 * premier index. Le rapport nomme ces collections (`collectionsCreated`), à blanc comme pour de bon : « rien à faire »
 * et « je vais créer » ne se ressemblent plus.
 *
 * Un index de même clé dont la durée de vie diffère (un `expiresAt` posé sans TTL) n'est jamais compté présent : le
 * point ne s'effacerait pas à 30 jours. Il n'est pas remplacé non plus, il est nommé dans `mismatched` pour une
 * décision à la main.
 *
 * À JOUER SUR LE STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), sauvegarde vérifiée d'abord.
 *
 * Exécution (DRY_RUN=1 pour simuler), puis relecture :
 *   docker exec -i -e DRY_RUN=1 meeshy-database mongosh meeshy --quiet < 2026-11-09-blood-location-indexes.mongodb.js
 *   docker exec -i meeshy-database mongosh meeshy --quiet < 2026-11-09-blood-location-indexes.mongodb.js
 *   docker exec -i meeshy-database mongosh meeshy --quiet --eval 'printjson(db.BloodLocationPoint.getIndexes())'
 */

const dryRun = process.env.DRY_RUN === '1';

const specs = [
  { collection: 'BloodLocationPoint', name: 'BloodLocationPoint_expiresAt_ttl', key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  { collection: 'BloodLocationPoint', name: 'BloodLocationPoint_ownerId_recordedAt', key: { ownerId: 1, recordedAt: -1 } },
  { collection: 'BloodLocationConsultation', name: 'BloodLocationConsultation_expiresAt_ttl', key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  { collection: 'BloodLocationConsultation', name: 'BloodLocationConsultation_observedId_consultedAt', key: { observedId: 1, consultedAt: -1 } },
];

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const existingCollections = db.getCollectionNames();
const absent = (collection) => !existingCollections.includes(collection);
const indexesOf = (collection) => (absent(collection) ? [] : db.getCollection(collection).getIndexes());

const report = {
  created: [],
  present: [],
  mismatched: [],
  collectionsCreated: specs.map((spec) => spec.collection).filter((name, i, all) => absent(name) && all.indexOf(name) === i),
};

specs.forEach((spec) => {
  const existing = indexesOf(spec.collection).find((index) => sameKey(index.key, spec.key));
  if (existing && existing.expireAfterSeconds !== spec.expireAfterSeconds) {
    report.mismatched.push(`${spec.collection}.${existing.name}`);
    return;
  }
  if (existing) {
    report.present.push(spec.name);
    return;
  }
  if (!dryRun) {
    const options = { name: spec.name, ...(spec.expireAfterSeconds === undefined ? {} : { expireAfterSeconds: spec.expireAfterSeconds }) };
    db.getCollection(spec.collection).createIndex(spec.key, options);
  }
  report.created.push(spec.name);
});

printjson({ dryRun, ...report });
