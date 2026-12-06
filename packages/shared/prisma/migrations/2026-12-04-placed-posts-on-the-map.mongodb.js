/**
 * Migration MongoDB — place sur la carte les publications qui portent un lieu
 * sans position de carte (#21576).
 *
 * ## L'anomalie
 *
 * `Post.geoPoint` (index 2dsphere, lu par `/posts/nearby` et la densité)
 * n'était écrit que si le client envoyait `discoverabilityPrecision`, que les
 * clients n'envoient pas par défaut. Une publication avec un lieu
 * (`metadata.location`, servi en clair à tout lecteur avec le badge) restait
 * donc absente de la carte. `PostService.createPost` place désormais toute
 * publication qui porte un lieu valide, au QUARTIER à défaut de précision
 * demandée (`placedPostPrecision`) ; ce script reprend les publications
 * existantes.
 *
 * ## Le remède
 *
 *   `metadata.location` aux coordonnées valides ET `geoPoint` nul ou absent
 *     ⇒ `geoPoint` = la cellule NEIGHBORHOOD (pas de 0,01°) du lieu, ordre GeoJSON [lng, lat]
 *     ⇒ `geoPrecision` = 'NEIGHBORHOOD'
 *
 * Même arrondi que `quantizeCoordinate` (`services/gateway/src/services/location/geoDiscoverability.ts`).
 * Une publication supprimée n'est pas reprise.
 *
 * Régime (celui de #9035, jamais `prisma db push`) :
 * - À BLANC par défaut : compte ce qui serait réparé, n'écrit rien. `APPLY=1` écrit.
 * - Idempotent : une publication réparée a un `geoPoint`, elle ne reparaît pas.
 * - Le journal compte et cite des `_id` ; jamais un lieu, jamais un contenu.
 *
 * ⚠️ **Une migration de données de PRODUCTION attend le feu vert du porteur**
 * (directive 2026-10-03, #9223), précédée d'une sauvegarde VÉRIFIÉE.
 *
 *   F=packages/shared/prisma/migrations/2026-12-04-placed-posts-on-the-map.mongodb.js
 *   B=/opt/meeshy/backups/2026-12-04-placed-posts-on-the-map
 *
 *   # production — APRÈS feu vert du porteur (auth `ops`, mot de passe par l'environnement)
 *   ssh root@meeshy.me "mkdir -p $B && docker exec meeshy-database mongodump --db meeshy --collection Post --archive --gzip > $B/prod-Post.archive.gz"
 *   ssh root@meeshy.me "docker exec -i meeshy-database mongosh meeshy --quiet" < $F
 *   ssh root@meeshy.me "docker exec -i -e APPLY=1 meeshy-database mongosh meeshy --quiet" < $F
 */

const APPLY = process.env.APPLY === '1';

const FILTER = {
  'metadata.location': { $exists: true, $ne: null },
  $or: [{ geoPoint: { $exists: false } }, { geoPoint: null }],
  deletedAt: null,
};

function validCoordinates(latitude, longitude) {
  return (
    typeof latitude === 'number' && typeof longitude === 'number' &&
    latitude >= -90 && latitude <= 90 &&
    longitude >= -180 && longitude <= 180
  );
}

function neighborhood(value) {
  return Number((Math.round(value / 0.01) * 0.01).toFixed(2));
}

function main() {
  const coll = db.getCollection('Post');
  const total = coll.countDocuments(FILTER);
  print(`[placed-posts] publications à placer : ${total} — mode ${APPLY ? 'APPLY' : 'À BLANC'}`);

  let placed = 0;
  let invalid = 0;
  coll.find(FILTER, { _id: 1, 'metadata.location': 1 }).sort({ _id: 1 }).forEach((post) => {
    const place = post.metadata && post.metadata.location;
    const latitude = place && place.latitude;
    const longitude = place && place.longitude;
    if (!validCoordinates(latitude, longitude)) {
      invalid = Number(invalid) + 1;
      print(`[placed-posts] coordonnées invalides, ignorée : ${post._id}`);
      return;
    }
    if (!APPLY) {
      placed = Number(placed) + 1;
      return;
    }
    const geoPoint = { type: 'Point', coordinates: [neighborhood(longitude), neighborhood(latitude)] };
    const result = coll.updateOne(
      { _id: post._id, $or: [{ geoPoint: { $exists: false } }, { geoPoint: null }] },
      { $set: { geoPoint, geoPrecision: 'NEIGHBORHOOD' } }
    );
    placed = Number(placed) + Number(result.modifiedCount || 0);
  });

  print(`[placed-posts] terminé — placées ${placed}, ignorées ${invalid}${APPLY ? '' : ' (à blanc : rien écrit)'}`);
  if (APPLY) {
    print(`[placed-posts] restant après application : ${coll.countDocuments(FILTER)} (attendu : ${invalid})`);
  }
}

main();
