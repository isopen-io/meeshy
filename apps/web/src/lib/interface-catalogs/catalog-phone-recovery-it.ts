import type { PhoneRecoveryCatalog } from '@/lib/i18n-phone-recovery-catalog';

/** Récupérer son compte par téléphone, reprendre son numéro — voir `catalog-phone-recovery-fr.ts`. */
const it = {
  'phoneRecovery.lead': 'Ricevi un codice via SMS.',
  'phoneRecovery.find': 'Trova il mio account',
  'phoneRecovery.found': 'Account trovato. Scrivi nome utente ed e-mail completi per ricevere il codice.',
  'phoneRecovery.found.username': 'Nome utente',
  'phoneRecovery.found.email': 'Indirizzo e-mail',
  'phoneRecovery.found.submit': 'Ricevi il codice',
  'phoneRecovery.sent': 'Codice inviato via SMS al {phone}.',
  'phoneRecovery.code': 'Codice ricevuto via SMS',
  'phoneRecovery.verify': 'Verifica',
  'phoneRecovery.resend': 'Invia di nuovo il codice',
  'phoneRecovery.resent': 'Codice inviato di nuovo.',
  'phoneRecovery.restart': 'Cambia numero',
  'phoneRecovery.working': 'Un momento…',
  'phoneRecovery.error.notFound': 'Nessun account può essere recuperato con questo numero.',
  'phoneRecovery.error.mismatch': 'Questi dati non corrispondono a questo account.',
  'phoneRecovery.error.exhausted': 'Troppi tentativi. Attendi {delay} prima di ricominciare.',
  'phoneRecovery.error.code': 'Codice errato o scaduto.',
  'phoneRecovery.error.expired': 'La richiesta è scaduta. Ricomincia.',
  'phoneRecovery.error.rateLimited': 'Troppi tentativi. Riprova più tardi.',
  'phoneRecovery.error.offline': 'Nessuna connessione. Controlla la rete e riprova.',
  'phoneRecovery.error.failed': 'Non ha funzionato. Riprova.',
  'phoneRecovery.transfer.title': 'Questo numero appartiene a un altro account',
  'phoneRecovery.transfer.body': 'Se è tuo, dimostralo via SMS. L’altro account non avrà più questo numero per accedere, e il titolare sarà avvisato.',
  'phoneRecovery.transfer.action': 'Riprendi questo numero',
  'phoneRecovery.transfer.signIn': 'È il mio account: accedi',
  'phoneRecovery.transfer.otherNumber': 'Inserisci un altro numero',
  'phoneRecovery.transfer.claim': 'Un numero ripreso non può accompagnare un indirizzo già usato. Inserisci un altro indirizzo.',
  'phoneRecovery.transfer.notMoved': 'Il tuo account è creato, ma non è stato possibile riprendere questo numero.',
  'phoneRecovery.transfer.addNumber': 'Aggiungi il mio numero',
  'phoneRecovery.transfer.continue': 'Continua',
} as const satisfies PhoneRecoveryCatalog;

export default it;
