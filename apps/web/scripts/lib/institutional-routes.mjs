/**
 * LES NEUF ADRESSES INSTITUTIONNELLES, déclarées UNE fois (la huitième,
 * `child-safety`, est la page de normes que Google Play exige — #9923 ; la
 * neuvième, `minors`, la page des 13 à 17 ans et de leurs parents — #24033).
 *
 * Trois consommateurs les lisent, et c'est la raison d'être de ce fichier :
 *
 *   1. `scripts/prerender-institutional.tsx` — qui ÉCRIT les documents ;
 *   2. `vite.config.ts` — qui les EXCLUT du repli de navigation du service
 *      worker (sans quoi la coquille de l'application les masque) ;
 *   3. `scripts/check-institutional.mjs` — qui VÉRIFIE, sur un navigateur
 *      réel, que chacune est servie depuis le cache et non depuis la coquille.
 *
 * Les trois listes ont divergé une fois : le préchauffage écrivait cinq pages
 * que le service worker ne connaissait pas, et personne ne s'en apercevait
 * parce que chaque moitié était juste de son côté. Une liste écrite deux fois
 * est une liste qui finira par dire deux choses.
 *
 * UN QUATRIÈME CONSOMMATEUR N'IMPORTE PAS CE FICHIER et ne le peut pas :
 * `nginx.conf` énumère ces mêmes adresses dans un `location ~` pour leur poser
 * leur en-tête de cache, en CONFIGURATION, hors de tout module. Ce miroir-là
 * n'avait aucun témoin — une page ajoutée ici et oubliée là-bas reste servie
 * par le `location /` générique, donc perd son en-tête SANS rien casser de
 * visible. `src/institutional/help-faq.test.tsx` confronte désormais les deux
 * (#7287).
 */
export const INSTITUTIONAL_ROUTES = ['about', 'child-safety', 'contact', 'faq', 'help', 'minors', 'partners', 'privacy', 'terms'];

/**
 * Les DEUX formes de chaque adresse, parce que les deux sont servies : sans
 * barre finale (`/about`) et avec (`/about/`). Le préchauffage écrit un fichier
 * pour chacune — `about.html` et `about/index.html` — après qu'un `/privacy`
 * sans barre est tombé dans le repli de l'application pendant que `/privacy/`
 * fonctionnait.
 */
export const INSTITUTIONAL_PATHS = INSTITUTIONAL_ROUTES.flatMap((r) => [`/${r}`, `/${r}/`]);

/**
 * Le motif que le service worker évalue pour DÉCIDER de ne pas servir la
 * coquille. `navigateFallbackDenylist` prend des expressions régulières ; celle
 * -ci est ancrée aux deux bouts pour qu'une adresse comme `/about-nous`, qui
 * appartient bien à l'application, ne soit pas exclue par erreur.
 */
export const INSTITUTIONAL_PATTERN = new RegExp(`^/(?:${INSTITUTIONAL_ROUTES.join('|')})/?$`);
