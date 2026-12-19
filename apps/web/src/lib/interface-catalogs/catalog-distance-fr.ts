/**
 * LA DISTANCE D'UN SANG (#18752, PRX-01) — la source des clés `distance.*` : « à 3,2 km », « à 400 m », « tout près »
 * de l'en-tête d'un direct, de la fiche et du profil, et leur forme lue (« Awa est à 3,2 kilomètres »). `{distance}`
 * est le nombre et son unité, au format de la locale (`Intl.NumberFormat`). Chargée à la demande
 * (`lib/i18n-distance-catalog.ts`).
 */
const fr = {
  'distance.title': 'Distance',
  'distance.at': 'à {distance}',
  'distance.near': 'tout près',
  'distance.spoken': '{name} est à {distance}',
  'distance.spokenNear': '{name} est tout près',
} as const;

export default fr;
