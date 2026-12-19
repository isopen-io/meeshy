/*
 * L'AMORCE DU GUIDE STATIQUE DE `/account/deletion` (#21170, planche vitrine § 8).
 *
 * nginx sert le guide prérendu à toute adresse sans jeton ni marqueur
 * d'application (`nginx.conf`, `location = /account/deletion`). Ce script, le
 * seul que le document charge (fichier de l'origine, donc sans condensat dans
 * la politique de sécurité, et `async` : la page se lit sans lui), rend la main
 * à l'application quand c'est elle qui doit répondre :
 *
 *  1. un COMPTE est déjà là (la même lecture que la landing, `landing-boot.ts`) :
 *     l'adresse revient avec `app=1`, que nginx sert par la coquille — la
 *     demande se fait sous session et mot de passe, dans l'application ;
 *  2. une langue a été CHOISIE dans Meeshy et la page n'en a pas reçu par
 *     l'adresse : la même page revient dans cette langue (`lang=`).
 *
 * Il ne quitte jamais `/account/deletion`. Les clés sont celles de
 * l'application (`SESSION_STORAGE_KEY`, `INTERFACE_LANGUAGE_KEY`), confrontées
 * par `src/institutional/deletion-guide-document.test.ts`.
 */
(function (w) {
  try {
    var store = w.localStorage;
    var params = new URLSearchParams(w.location.search);
    var back = function () {
      w.location.replace(w.location.pathname + '?' + params.toString() + w.location.hash);
    };
    var held = null;
    try {
      held = JSON.parse(store.getItem('meeshy.session') || 'null');
    } catch (e) {
      held = null;
    }
    var member =
      held !== null &&
      typeof held === 'object' &&
      typeof held.expiresAt === 'number' &&
      held.expiresAt > Date.now() &&
      held.kind !== 'guest' &&
      typeof held.token === 'string';
    if (member) {
      params.set('app', '1');
      back();
      return;
    }
    var chosen = store.getItem('meeshy.interface-language');
    var page = w.document.documentElement.getAttribute('lang');
    var known = ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'];
    if (params.has('lang') || chosen === null || chosen === page || known.indexOf(chosen) < 0) return;
    params.set('lang', chosen);
    back();
  } catch (e) {
    /* Stockage refusé (mode privé) : la page reste celle que nginx a servie. */
  }
})(window);
