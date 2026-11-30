/** LE SOMMEIL DÉDUIT (#18740) — les clés `sleep.*`, source française : `catalog-sleep-fr.ts`. */
import type { SleepCatalog } from '../i18n-sleep-catalog';

const it = {
  'sleep.detail.title': 'Sonno',
  'sleep.detail.asleep': 'Dorme dalle {time}',
  'sleep.detail.awake': 'In piedi dalle {time}',
  'sleep.announce.woke': '{name}: sveglia alle {time}',
  'sleep.announce.wokeSomeone': 'Una persona Vicina: sveglia alle {time}',
  'sleep.share.title': 'Condividi il mio sonno',
  'sleep.share.explain': '{name} vede se dormi o sei in piedi, e da quando.',
  'sleep.share.needsConsent': 'Prima dai il tuo consenso nel profilo, in «Condividi il mio sonno».',
  'sleep.global.title': 'Condividi il mio sonno',
  'sleep.global.what': 'Cosa viene condiviso: se dormi o sei in piedi, e da quando, dedotto dalla ricarica notturna del telefono.',
  'sleep.global.who': 'Con chi: solo i Vicini e il Sangue a cui lo apri, uno per uno.',
  'sleep.global.withdraw': 'Per ritirarlo, disattivalo qui: è immediato.',
  'sleep.global.question': 'Da dove viene ciò che condivido?',
  'sleep.global.webNote': 'Il tuo telefono lo deduce da solo. Questo browser non legge né la ricarica né l’attività: qui puoi solo correggere.',
  'sleep.global.minor': 'Questa condivisione è riservata a chi ha almeno 15 anni.',
  'sleep.global.stale': 'Il testo del consenso è cambiato: rileggilo e riprova.',
  'sleep.manual.title': 'Correggi ora',
  'sleep.manual.asleep': 'Vado a dormire',
  'sleep.manual.awake': 'Sono in piedi',
  'sleep.manual.sent': 'Fatto.',
  'sleep.settings.failed': 'Non è stato possibile salvare l’impostazione.',
  'sleep.settings.offline': 'Offline: l’impostazione non è stata salvata.',
  'sleep.settings.busy': 'Riprova tra un istante.',
} as const satisfies SleepCatalog;

export default it;
