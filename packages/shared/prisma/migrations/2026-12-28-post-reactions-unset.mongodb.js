/**
 * Migration MongoDB — le Json legacy `Post.reactions` quitte les documents (#7423).
 *
 * La liste `[{ userId, emoji, createdAt }]` n'est plus lue ni tenue à jour depuis #7406 : elle garde des réacteurs
 * partis depuis. La source de vérité est la collection `PostReaction`, l'agrégat voyage par `reactionSummary` et
 * `reactionCount`. Ce script retire la seule clé `reactions`, par lots de `BATCH_SIZE` (500) ; l'agrégat, les vues et
 * le contenu restent tels quels. Il compte, et ne cite jamais une personne ni un emoji.
 *
 * À BLANC PAR DÉFAUT : rien ne s'écrit sans APPLY=1, et DRY_RUN=1 l'emporte sur APPLY=1. Idempotent. Sortie 2 si la
 * collection est vide ou illisible : ce n'est jamais « 0 à effacer, tout va bien ».
 *
 * AVANT DE LE JOUER, vérifier que le rattrapage `scripts/migrate-post-reactions.ts` (Phase 3G, retiré avec la colonne,
 * lisible par `git show d42d8f66ad8`) a bien eu lieu sur
 * cette base : une réaction d'avant `PostReaction` qui n'y a jamais été copiée n'existe QUE dans cette liste, et
 * l'effacement serait sans retour. Le code marche avant comme après ; un ancien serveur aussi (il servait cette liste à
 * la seule fiche de modération, et y réécrivait une liste vide : le script se rejoue après le déploiement).
 *
 * STAGING D'ABORD ; en production, avec le feu vert du porteur (#9223), après une sauvegarde vérifiée :
 *   mongodump --db meeshy --collection Post
 * Retour arrière : restaurer la clé depuis cette sauvegarde.
 *
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-28-post-reactions-unset.mongodb.js
 *   infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-28-post-reactions-unset.mongodb.js APPLY=1
 */

const apply = process.env.APPLY === '1' && process.env.DRY_RUN !== '1';
const batchSize = Number(process.env.BATCH_SIZE || 500);
const CARRIES = { reactions: { $exists: true } };

const play = () => {
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    print('BATCH_SIZE doit être un entier positif. Rien n’a été fait.');
    return 2;
  }
  const posts = db.getCollection('Post');
  if (posts.countDocuments({}) === 0) {
    print('ILLISIBLE : la collection Post est vide (accès refusé ou mauvaise base). Rien n’a été fait.');
    return 2;
  }

  const carriers = posts.countDocuments(CARRIES);
  let batches = 0;
  let erased = 0;
  let after = null;
  for (;;) {
    const filter = after === null ? CARRIES : { $and: [CARRIES, { _id: { $gt: after } }] };
    const ids = posts.find(filter, { _id: 1 }).sort({ _id: 1 }).limit(batchSize).toArray().map((post) => post._id);
    if (ids.length === 0) break;
    batches += 1;
    if (apply) erased += posts.updateMany({ _id: { $in: ids } }, { $unset: { reactions: '' } }).modifiedCount;
    after = ids[ids.length - 1];
  }

  print(apply ? '===== Post.reactions — effacement =====' : '===== Post.reactions — À BLANC, rien n’est écrit =====');
  print(`Post — lots de ${batchSize} : ${batches}, à effacer : ${carriers}, effacées : ${erased}`);
  print(`Porteurs restants : ${posts.countDocuments(CARRIES)}`);
  return 0;
};

// Lu sur l'entrée standard, mongosh continue après une erreur et sort en 0 : c'est ici que l'échec devient une sortie.
// `return play()` ne serait pas attendu dans le `try` : l'erreur passerait à côté du `catch`. D'où la variable.
const verdict = (() => {
  try {
    const done = play();
    return done;
  } catch (error) {
    print(`ILLISIBLE : ${error.message}. Le script s’est arrêté là, son compte rendu n’existe pas.`);
    return 2;
  }
})();
if (verdict !== 0) quit(verdict);
