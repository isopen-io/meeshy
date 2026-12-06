/** « JE NE ME SENS PAS BIEN » (#18749) — les clés `unwell.*`, source française : `catalog-unwell-fr.ts`. */
import type { UnwellCatalog } from '../i18n-unwell-catalog';

const it = {
  'unwell.title': 'Avvisare il mio Sangue se non mi sento bene',
  'unwell.consent.what': 'Cosa parte: un avviso «ha bisogno di te» e, in Meeshy, «non si sente bene dalle 14:10». Mai un testo libero, mai una misurazione.',
  'unwell.consent.who': 'A chi: a tutto il tuo Sangue, attuale e futuro. Puoi escludere ogni persona dalla sua scheda.',
  'unwell.consent.duration': 'Per quanto: al massimo 12 ore, o fino a «Sto meglio». Dopo non si conserva nulla.',
  'unwell.consent.server': 'Meeshy vede questo segnale per trasmetterlo: non è cifrato end-to-end.',
  'unwell.consent.emergency': 'In caso di emergenza, chiama il 112.',
  'unwell.consent.withdraw': 'Per fermarlo, disattivalo qui: lo stato si cancella subito per il tuo Sangue.',
  'unwell.consent.toggle': 'Accetto di avvisare il mio Sangue',
  'unwell.declare': 'Non mi sento bene',
  'unwell.declare.needsConsent': 'Prima attiva il consenso qui sopra.',
  'unwell.better': 'Sto meglio',
  'unwell.sent': 'Il tuo Sangue è avvisato dalle {time}',
  'unwell.sentCount': 'Persone avvisate: {count}',
  'unwell.betterSent': 'Fatto: l’avviso è stato ritirato.',
  'unwell.detail.title': 'Non si sente bene',
  'unwell.detail.since': 'Non si sente bene dalle {time}',
  'unwell.announce.declared': '{name} non si sente bene',
  'unwell.announce.declaredSomeone': 'Una persona del tuo Sangue non si sente bene',
  'unwell.share.title': 'Avvisare se non mi sento bene',
  'unwell.share.explain': '{name} riceve un avviso quando dici «Non mi sento bene».',
  'unwell.share.needsConsent': 'Prima dai il tuo consenso nel profilo, in «Avvisare il mio Sangue se non mi sento bene».',
  'unwell.problem.minor': 'Questo avviso è riservato a chi ha almeno 15 anni. Per chiedere aiuto, scrivi a una persona vicina in una conversazione.',
  'unwell.problem.stale': 'Il testo del consenso è cambiato: rileggilo, poi riattiva l’avviso.',
  'unwell.problem.consentRequired': 'Serve il tuo consenso: attivalo qui sopra.',
  'unwell.problem.busy': 'Riprova tra un istante.',
  'unwell.problem.offline': 'Offline: non è stato inviato nulla.',
  'unwell.problem.failed': 'Non è stato possibile salvare.',
} as const satisfies UnwellCatalog;

export default it;
