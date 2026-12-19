/**
 * Migration MongoDB — les index du SONDAGE DANS UN MESSAGE (#12638), sans `prisma db push` (#9035).
 *
 * Deux collections NOUVELLES, `Poll` et `PollVote` : aucune donnée n'existe, aucune n'est lue ni modifiée.
 * - Poll(messageId) UNIQUE         — un message porte au plus un sondage ; `findUnique({ messageId })` ;
 * - Poll(conversationId)           — les sondages d'une conversation ;
 * - PollVote(pollId, participantId) UNIQUE — UN vote par membre : c'est cet index qui refuse le second
 *   (P2002), la passerelle rejoue alors l'upsert une fois ;
 * - PollVote(pollId)               — les décomptes.
 *
 * À JOUER AVANT le déploiement de la passerelle qui sert les routes de sondage : sans l'index unique, deux
 * votes simultanés d'un même membre créeraient deux lignes. Staging d'abord ; en production, feu vert du
 * porteur (#9223). Idempotente : un index de même clé déjà présent est laissé tel quel. Retour arrière :
 * `dropIndex` des noms créés.
 *
 *   docker exec -i -e DRY_RUN=1 meeshy-database mongosh meeshy --quiet < 2026-11-27-poll-indexes.mongodb.js
 *   docker exec -i meeshy-database mongosh meeshy --quiet < 2026-11-27-poll-indexes.mongodb.js
 */

const dryRun = process.env.DRY_RUN === '1';

const specs = [
  { collection: 'Poll', name: 'Poll_messageId_key', key: { messageId: 1 }, unique: true },
  { collection: 'Poll', name: 'Poll_conversationId_idx', key: { conversationId: 1 }, unique: false },
  { collection: 'PollVote', name: 'PollVote_pollId_participantId_key', key: { pollId: 1, participantId: 1 }, unique: true },
  { collection: 'PollVote', name: 'PollVote_pollId_idx', key: { pollId: 1 }, unique: false },
];

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const report = { created: [], present: [] };

specs.forEach((spec) => {
  const existing = db.getCollectionNames().includes(spec.collection) ? db.getCollection(spec.collection).getIndexes() : [];
  if (existing.some((index) => sameKey(index.key, spec.key))) {
    report.present.push(`${spec.collection}.${spec.name}`);
    return;
  }
  if (!dryRun) db.getCollection(spec.collection).createIndex(spec.key, { name: spec.name, unique: spec.unique });
  report.created.push(`${spec.collection}.${spec.name}${dryRun ? ' (dry run)' : ''}`);
});

printjson(report);
