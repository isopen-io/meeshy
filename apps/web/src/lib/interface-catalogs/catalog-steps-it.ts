/** MES PAS DU JOUR (#18750) — les clés `steps.*`, source française : `catalog-steps-fr.ts`. */
import type { StepsCatalog } from '../i18n-steps-catalog';

const it = {
  'steps.title': 'Condividere i miei passi del giorno',
  'steps.consent.what': 'Cosa viene inviato: il numero di passi e la distanza del giorno, arrotondati (al centinaio di passi, ai 100 m). Mai un percorso, mai una posizione, mai un registro ora per ora.',
  'steps.consent.who': 'A chi: a tutto il tuo Sangue, attuale e futuro. Puoi escludere ogni persona dalla sua scheda.',
  'steps.consent.duration': 'Per quanto tempo: solo per la giornata. I passi si cancellano poco dopo mezzanotte; niente viene conservato oltre.',
  'steps.consent.server': 'Meeshy vede questi numeri per trasmetterli: non sono cifrati end-to-end.',
  'steps.consent.source': 'Li conta l’app Meeshy del tuo telefono, mai questo browser. Non è una misura medica.',
  'steps.consent.withdraw': 'Per smettere, disattiva qui: i tuoi passi si cancellano subito per il tuo Sangue.',
  'steps.consent.toggle': 'Accetto di condividere i miei passi del giorno',
  'steps.detail.title': 'Passi di oggi',
  'steps.today': '{steps} passi oggi',
  'steps.todayWithDistance': '{steps} passi · {distance} oggi',
  'steps.spoken': '{name} ha fatto {steps} passi oggi',
  'steps.spokenWithDistance': '{name} ha fatto {steps} passi oggi, {distance}',
  'steps.share.title': 'Condividere i miei passi del giorno con {name}',
  'steps.share.needsConsent': 'Prima dai il tuo consenso nel tuo profilo, in «Condividere i miei passi del giorno».',
  'steps.problem.minor': 'Questa condivisione è riservata a chi ha almeno 15 anni.',
  'steps.problem.stale': 'Il testo del consenso è cambiato: rileggilo, poi riattiva la condivisione.',
  'steps.problem.busy': 'Riprova tra un momento.',
  'steps.problem.offline': 'Offline: non è stato salvato nulla.',
  'steps.problem.failed': 'Non è stato possibile salvare.',
} as const satisfies StepsCatalog;

export default it;
