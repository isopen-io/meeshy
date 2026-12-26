/**
 * Migration MongoDB — dix index déclarés au schéma qu'aucune migration ne posait (#26557), sans `prisma db push` (#9035).
 *
 * Chacun était écrit dans `schema.prisma` et absent des deux bases : le code qui s'appuie dessus balayait la collection.
 * Aucun n'est unique, aucun n'expire : rien n'est lu, modifié ni effacé, seuls des index de lecture s'ajoutent.
 *
 * Un index se reconnaît à sa CLÉ ; rien ne se passe s'il existe. Idempotente. Une base qui ne rend aucune collection
 * (accès refusé, mauvais nom) sort en 2 : ce n'est jamais « 0 créé, tout va bien ».
 *
 * À JOUER SUR LE STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), sauvegarde vérifiée d'abord.
 * Retour arrière : `dropIndex` des noms créés.
 *
 * Exécution sur l'hôte, par un FICHIER et avec l'accès de la base (`$U`, jamais affiché) — `mongosh < fichier` lit ligne
 * par ligne et continue après un refus. DRY_RUN=1 pour simuler :
 *   docker exec -i -e U -e DRY_RUN=1 meeshy-database-staging sh -c \
 *     'cat > /tmp/m.js; mongosh "$U" --quiet /tmp/m.js; echo "sortie $?"; rm -f /tmp/m.js' < 2026-12-26-forgotten-schema-indexes.mongodb.js
 * Relecture : `node scripts/ci/index-du-schema.mjs --releve | … | node scripts/ci/index-du-schema.mjs --comparer`.
 */

const dryRun = process.env.DRY_RUN === '1';

const specs = [
  { collection: 'Conversation', name: 'Conversation_purgeAfter_idx', key: { purgeAfter: 1 } },
  { collection: 'CommunityMember', name: 'CommunityMember_communityId_isActive_joinedAt_idx', key: { communityId: 1, isActive: 1, joinedAt: 1 } },
  { collection: 'Report', name: 'Report_status_priority_createdAt_idx', key: { status: 1, priority: 1, createdAt: 1 } },
  { collection: 'CallCaptureEvent', name: 'CallCaptureEvent_callSessionId_createdAt_idx', key: { callSessionId: 1, createdAt: 1 } },
  {
    collection: 'CallCaptureEvent',
    name: 'CallCaptureEvent_callSessionId_participantId_kind_createdAt_idx',
    key: { callSessionId: 1, participantId: 1, kind: 1, createdAt: 1 },
  },
  { collection: 'E2EEBindingProof', name: 'E2EEBindingProof_userId_signedAt_idx', key: { userId: 1, signedAt: 1 } },
  { collection: 'UserSticker', name: 'UserSticker_filePath_idx', key: { filePath: 1 } },
  { collection: 'UserStickerCitation', name: 'UserStickerCitation_stickerId_createdAt_idx', key: { stickerId: 1, createdAt: 1 } },
  { collection: 'PartnerProfile', name: 'PartnerProfile_verifiedAt_idx', key: { verifiedAt: 1 } },
  { collection: 'KernelItem', name: 'KernelItem_vaultId_depositKeyId_idx', key: { vaultId: 1, depositKeyId: 1 } },
];

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const report = { created: [], present: [] };
const collections = db.getCollectionNames();

for (const spec of collections.length > 0 ? specs : []) {
  const existing = collections.includes(spec.collection) ? db.getCollection(spec.collection).getIndexes() : [];
  const match = existing.find((index) => sameKey(index.key, spec.key));
  if (match) {
    report.present.push(`${spec.collection}.${match.name}`);
    continue;
  }
  if (!dryRun) db.getCollection(spec.collection).createIndex(spec.key, { name: spec.name });
  report.created.push(`${spec.collection}.${spec.name}`);
}

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Index oubliés du schéma =====');
print(`Créés (${report.created.length}) :`);
report.created.forEach((line) => print(`  + ${line}`));
print(`Déjà présents (${report.present.length}) :`);
report.present.forEach((line) => print(`  = ${line}`));
if (collections.length === 0) {
  print('ILLISIBLE : la base ne rend aucune collection. Rien n’a été fait.');
  quit(2);
}
