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
 *
 * « TU AS LA CHARGE ? » (spec 2026-12-06 § 2) : un worker ne lit pas la batterie, la bannière `device_battery_ask`
 * n'offre donc ni Oui ni Non. La toucher ouvre l'application SUR la modale de la demande : un onglet neuf reçoit la
 * page du demandeur avec la demande en paramètres, un onglet ouvert reçoit le message du toucher, dont les `data`
 * disent la même demande (`src/lib/battery/battery-ask-intent.ts`). La modale répond avec `navigator.getBattery`.
 */
/** JUMEAUX de `CIRCLE_SIGNAL_PUSH_TYPES_WEB` (`src/lib/api/unwell.ts`). */
const CIRCLE_SIGNAL_PUSH_TYPE = 'circle_signal';
const CIRCLE_SIGNAL_CLEARED_PUSH_TYPE = 'circle_signal_cleared';
/** JUMEAUX de `CALL_AVAILABILITY_PUSH_TYPES_WEB` (`src/lib/api/call-availability.ts`). */
const CALL_AVAILABILITY_PUSH_TYPE = 'call_availability';
const CALL_AVAILABILITY_ENDED_PUSH_TYPE = 'call_availability_ended';

/** JUMEAUX de `BATTERY_ASK_PUSH_TYPE` et `BATTERY_ASK_PARAMS` (`src/lib/battery/battery-ask-intent.ts`). */
const BATTERY_ASK_PUSH_TYPE = 'device_battery_ask';
const BATTERY_ASK_PARAMS = { askId: 'charge', level: 'niveau', charging: 'secteur', displayName: 'nom', username: 'pseudo' };
const BATTERY_ASK_ID = /^[0-9a-f]{32}$/i;

const estDemandeDeCharge = (data) =>
  texte(data.type) === BATTERY_ASK_PUSH_TYPE && BATTERY_ASK_ID.test(texte(data.askId)) && texte(data.userId) !== '';

/** La page du demandeur, la demande en paramètres : un onglet neuf l'ouvre en modale, puis les retire. */
function adresseDeLaDemande(data) {
  const query = new URLSearchParams();
  query.set(BATTERY_ASK_PARAMS.askId, texte(data.askId));
  if (/^\d{1,3}$/.test(texte(data.askerLevel))) query.set(BATTERY_ASK_PARAMS.level, texte(data.askerLevel));
  if (texte(data.askerCharging) === 'true') query.set(BATTERY_ASK_PARAMS.charging, '1');
  if (texte(data.senderDisplayName) !== '') query.set(BATTERY_ASK_PARAMS.displayName, texte(data.senderDisplayName));
  if (texte(data.senderUsername) !== '') query.set(BATTERY_ASK_PARAMS.username, texte(data.senderUsername));
  return '/u/' + encodeURIComponent(texte(data.userId)) + '?' + query.toString();
}

/** Onglet ouvert : la page du demandeur et les `data` de la demande ; sinon un onglet neuf sur l'adresse. */
async function ouvrirDemandeDeCharge(data) {
  const ouvertes = await fenetres();
  const client = ouvertes[0];
  if (client === undefined) {
    await self.clients.openWindow(adresseDeLaDemande(data));
    return;
  }
  try {
    await client.focus();
  } catch {
    /* Voir `ouvrir()`. */
  }
  client.postMessage({ type: NOTIFICATION_CLICKED_MESSAGE, url: '/u/' + encodeURIComponent(texte(data.userId)), data: data });
}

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
  return type === TALKIE_PUSH_TYPE || estDemandeEnregistrement(data) || estDemandeDeCharge(data) || (OUVRENT_LA_PERSONNE.indexOf(type) >= 0 && texte(data.userId) !== '');
}

function toucherDedie(data, action) {
  if (texte(data.type) === TALKIE_PUSH_TYPE) return ouvrirTalkie(data, action);
  if (estDemandeEnregistrement(data)) return repondreEnregistrement(data, action);
  if (estDemandeDeCharge(data)) return ouvrirDemandeDeCharge(data);
  return ouvrir(data, '/u/' + encodeURIComponent(texte(data.userId)));
}
