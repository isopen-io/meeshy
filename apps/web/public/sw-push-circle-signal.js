/**
 * « JE NE ME SENS PAS BIEN », ONGLET FERMÉ (#18749, SAN-02), à part de `sw-push.js` pour que ce dernier tienne dans
 * son budget de taille. Chargé par `importScripts` après `sw-push.js` et `sw-push-talkie.js`
 * (`SERVICE_WORKER_SCRIPTS`, `vite/pwa.ts`) : les scripts classiques partagent la portée globale du worker, si bien
 * que `sw-push.js` appelle `pushDedie` / `estToucherDedie` / `toucherDedie` d'ici, à l'exécution d'un écouteur.
 *
 * La passerelle pousse `circle_signal` (« X a besoin de vous », rien de la santé) : le worker la montre comme toute
 * bannière. La levée, `circle_signal_cleared`, RETIRE la bannière de la même personne et n'affiche RIEN : une
 * bannière périmée ne doit pas rester, et sa remplaçante ne dirait rien d'utile. Toucher la bannière ouvre le profil
 * de la personne. Ce worker n'écrit jamais lui-même un mot de santé dans une notification.
 */
/** JUMEAUX de `CIRCLE_SIGNAL_PUSH_TYPES_WEB` (`src/lib/api/unwell.ts`). */
const CIRCLE_SIGNAL_PUSH_TYPE = 'circle_signal';
const CIRCLE_SIGNAL_CLEARED_PUSH_TYPE = 'circle_signal_cleared';

async function leverSignal(data) {
  const userId = texte(data.userId);
  if (userId === '') return;
  const affichees = await self.registration.getNotifications();
  affichees
    .filter((notification) => {
      const donnees = objet(notification.data);
      return texte(donnees.type) === CIRCLE_SIGNAL_PUSH_TYPE && texte(donnees.userId) === userId;
    })
    .forEach((notification) => notification.close());
}

/** Les pushs qui ne suivent pas le chemin des bannières : leur propre écouteur, ou `null`. */
function pushDedie(type) {
  if (type === TALKIE_PUSH_TYPE) return annoncerTalkie;
  if (type === CIRCLE_SIGNAL_CLEARED_PUSH_TYPE) return leverSignal;
  return null;
}

function estToucherDedie(data) {
  const type = texte(data.type);
  return type === TALKIE_PUSH_TYPE || (type === CIRCLE_SIGNAL_PUSH_TYPE && texte(data.userId) !== '');
}

function toucherDedie(data, action) {
  if (texte(data.type) === TALKIE_PUSH_TYPE) return ouvrirTalkie(data, action);
  return ouvrir(data, '/u/' + encodeURIComponent(texte(data.userId)));
}
