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
 *
 * « DISPO POUR UN APPEL » (#18743, TEL-07) suit la même mécanique : `call_availability` s'affiche comme toute bannière
 * (texte composé et traduit par la passerelle), `call_availability_ended` RETIRE la bannière livrée de la même personne
 * sans rien afficher, et le toucher ouvre la personne — le worker n'a pas de session pour retrouver le direct ; la page
 * de la personne porte « Écrire » et « Appeler ».
 */
/** JUMEAUX de `CIRCLE_SIGNAL_PUSH_TYPES_WEB` (`src/lib/api/unwell.ts`). */
const CIRCLE_SIGNAL_PUSH_TYPE = 'circle_signal';
const CIRCLE_SIGNAL_CLEARED_PUSH_TYPE = 'circle_signal_cleared';
/** JUMEAUX de `CALL_AVAILABILITY_PUSH_TYPES_WEB` (`src/lib/api/call-availability.ts`). */
const CALL_AVAILABILITY_PUSH_TYPE = 'call_availability';
const CALL_AVAILABILITY_ENDED_PUSH_TYPE = 'call_availability_ended';

/** Retire les bannières livrées de `type` qui nomment la personne de `data` ; n'affiche rien. */
async function retirerBannieres(type, data) {
  const userId = texte(data.userId);
  if (userId === '') return;
  const affichees = await self.registration.getNotifications();
  affichees
    .filter((notification) => {
      const donnees = objet(notification.data);
      return texte(donnees.type) === type && texte(donnees.userId) === userId;
    })
    .forEach((notification) => notification.close());
}

const leverSignal = (data) => retirerBannieres(CIRCLE_SIGNAL_PUSH_TYPE, data);
const eteindreDispo = (data) => retirerBannieres(CALL_AVAILABILITY_PUSH_TYPE, data);

/** Les bannières dont le toucher ouvre la personne qu'elles nomment. */
const OUVRENT_LA_PERSONNE = [CIRCLE_SIGNAL_PUSH_TYPE, CALL_AVAILABILITY_PUSH_TYPE];

/** Les pushs qui ne suivent pas le chemin des bannières : leur propre écouteur, ou `null`. */
function pushDedie(type) {
  if (type === TALKIE_PUSH_TYPE) return annoncerTalkie;
  if (type === CIRCLE_SIGNAL_CLEARED_PUSH_TYPE) return leverSignal;
  if (type === CALL_AVAILABILITY_ENDED_PUSH_TYPE) return eteindreDispo;
  return null;
}

function estToucherDedie(data) {
  const type = texte(data.type);
  return type === TALKIE_PUSH_TYPE || (OUVRENT_LA_PERSONNE.indexOf(type) >= 0 && texte(data.userId) !== '');
}

function toucherDedie(data, action) {
  if (texte(data.type) === TALKIE_PUSH_TYPE) return ouvrirTalkie(data, action);
  return ouvrir(data, '/u/' + encodeURIComponent(texte(data.userId)));
}
