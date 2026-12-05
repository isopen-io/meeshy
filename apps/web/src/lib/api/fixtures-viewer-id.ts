/**
 * L'IDENTIFIANT DU LECTEUR DE FIXTURE, SEUL DANS SON MODULE (#21644).
 *
 * `client.ts` est dans la première peinture et ne lit de tout le jeu de
 * fixtures que cette constante (`currentOwnerCredential`). L'importer depuis
 * `fixtures-base.ts` tirait ce module entier dans le socle — 1,39 Ko gzip de
 * participants, d'avatars SVG et d'horloges calculées au chargement. Il vit
 * donc ici, et `fixtures-base.ts` le réexporte pour ses autres lecteurs.
 */
export const VIEWER_ID = 'u-viewer';
