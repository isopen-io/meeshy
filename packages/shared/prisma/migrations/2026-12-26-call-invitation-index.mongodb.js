/**
 * Migration MongoDB — l'index des invitations à un appel (#26558), sans `prisma db push` (#9035).
 *
 * - CallSession (invitedUserIds) : ouvrir ou vider son journal des appels cherche les appels où l'on a été invité
 *   (`services/gateway/src/services/calls/callHistoryList.ts`). La recherche relisait tous les appels de la fenêtre.
 *
 * Aucune donnée n'est lue ni modifiée. Un index se reconnaît à sa CLÉ ; un index de même clé mais partiel, épars ou à
 * collation propre est SIGNALÉ (sortie 2), jamais remplacé. Idempotente. Le code rend les mêmes réponses avant et
 * après : sans l'index, il parcourt encore les appels de la fenêtre.
 *
 * À JOUER SUR LE STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), sauvegarde vérifiée d'abord,
 * hors pic. Retour arrière : `db.CallSession.dropIndex('CallSession_invitedUserIds_idx')`.
 *
 * Exécution (DRY_RUN=1 pour simuler) :
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-26-call-invitation-index.mongodb.js DRY_RUN=1
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-26-call-invitation-index.mongodb.js
 * En production, le même avec `production` et le feu vert (FEU_VERT). Vérification (attendu : IXSCAN) :
 *   db.CallSession.find({ invitedUserIds: new ObjectId() }).explain().queryPlanner.winningPlan
 */

const dryRun = process.env.DRY_RUN === '1';

const specs = [
  { collection: 'CallSession', name: 'CallSession_invitedUserIds_idx', key: { invitedUserIds: 1 } },
];

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const servesEveryRead = (index) => index.partialFilterExpression === undefined && index.sparse !== true && index.collation === undefined;

const report = { created: [], present: [], blocked: [] };
const collections = db.getCollectionNames();

for (const spec of specs) {
  const existing = collections.includes(spec.collection) ? db.getCollection(spec.collection).getIndexes() : [];
  const match = existing.find((index) => sameKey(index.key, spec.key));

  if (match && !servesEveryRead(match)) {
    report.blocked.push(`${spec.collection}.${match.name} — même clé, mais partiel, épars ou à collation propre`);
    continue;
  }
  if (match) {
    report.present.push(`${spec.collection}.${match.name}`);
    continue;
  }
  if (!dryRun) db.getCollection(spec.collection).createIndex(spec.key, { name: spec.name });
  report.created.push(`${spec.collection}.${spec.name}`);
}

print(dryRun ? '===== SIMULATION — rien n’est écrit =====' : '===== Index des invitations à un appel =====');
print(`Créés (${report.created.length}) :`);
report.created.forEach((line) => print(`  + ${line}`));
print(`Déjà présents (${report.present.length}) :`);
report.present.forEach((line) => print(`  = ${line}`));
print(`Bloqués (${report.blocked.length}) :`);
report.blocked.forEach((line) => print(`  ! ${line}`));
if (report.blocked.length > 0) quit(2);
