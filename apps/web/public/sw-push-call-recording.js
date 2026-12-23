/**
 * LA DEMANDE D'ACCORD D'ENREGISTREMENT D'APPEL, ONGLET MASQUÉ (#24264), à part de `sw-push.js` pour que ce dernier
 * tienne dans son budget de taille. Chargé par `importScripts` après `sw-push-circle-signal.js`
 * (`SERVICE_WORKER_SCRIPTS`, `vite/pwa.ts`) : les scripts classiques partagent la portée globale du worker, si bien que
 * `sw-push-circle-signal.js` appelle `repondreEnregistrement` d'ici, à l'exécution d'un écouteur.
 *
 * Ce n'est PAS un push : la notification est posée par la PAGE (`src/lib/calls/call-recording-away.ts`), seule à savoir
 * qu'une demande attend sa réponse et que l'onglet est masqué. Le worker ne fait que porter le toucher :
 * - « Accepter » / « Refuser » remettent la réponse à CHAQUE onglet ouvert, SANS en mettre un au premier plan — un
 *   worker n'a pas de connexion, la page seule répond à la passerelle, et le worker ne sait pas quel onglet porte
 *   l'appel : seul celui dont la demande COURANTE porte cette `recordingId` la retient, les autres l'ignorent ;
 * - le corps de la notification met l'onglet au premier plan, où la carte d'accord reprend la question ;
 * - fermer la notification ne passe par ici que pour l'ÉCOUTEUR `notificationclose`, qui n'écrit rien : fail-closed.
 *
 * Sans onglet ouvert, il n'y a plus de demande à porter (la page l'a perdue avec l'appel) : rien ne s'ouvre.
 */
/** JUMEAUX de `src/lib/calls/call-recording-away.ts`. */
const CALL_RECORDING_ASK_PUSH_TYPE = 'call_recording_ask';
const CALL_RECORDING_ANSWER_MESSAGE = 'CALL_RECORDING_ANSWER';
const CALL_RECORDING_ACCEPT_ACTION = 'call-recording-accept';
const CALL_RECORDING_REFUSE_ACTION = 'call-recording-refuse';

const estDemandeEnregistrement = (data) => texte(data.type) === CALL_RECORDING_ASK_PUSH_TYPE && texte(data.recordingId) !== '';

async function repondreEnregistrement(data, action) {
  const ouvertes = await fenetres();
  if (action === CALL_RECORDING_ACCEPT_ACTION || action === CALL_RECORDING_REFUSE_ACTION) {
    const reponse = { type: CALL_RECORDING_ANSWER_MESSAGE, recordingId: texte(data.recordingId), accepted: action === CALL_RECORDING_ACCEPT_ACTION };
    ouvertes.forEach((client) => client.postMessage(reponse));
    return;
  }
  const client = ouvertes[0];
  if (client === undefined) return;
  await Promise.resolve()
    .then(() => client.focus())
    .catch(() => undefined);
}
