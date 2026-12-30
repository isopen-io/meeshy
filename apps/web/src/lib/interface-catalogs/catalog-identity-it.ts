import type { IdentityCatalog } from '@/lib/i18n-identity-catalog';

/** Changer de pseudo, d’adresse ou de numéro — voir `catalog-identity-fr.ts`. */
const it = {
  'identity.username.title': 'Cambia nome utente',
  'identity.username.new': 'Nuovo nome utente',
  'identity.username.rule': 'Da {min} a {max} caratteri: lettere senza accento, cifre, - e _. Un cambio ogni 30 giorni.',
  'identity.email.title': 'Cambia indirizzo e-mail',
  'identity.email.new': 'Nuovo indirizzo e-mail',
  'identity.phone.title': 'Cambia numero',
  'identity.phone.new': 'Nuovo numero',
  'identity.phone.hint': 'Con il prefisso del paese, per esempio +39.',
  'identity.password': 'Password attuale',
  'identity.password.forgot': 'Password dimenticata?',
  'identity.send.email': 'Invia il link',
  'identity.send.phone': 'Invia il codice',
  'identity.code': 'Codice ricevuto via SMS',
  'identity.verify': 'Verifica',
  'identity.resend': 'Invia di nuovo',
  'identity.resent': 'Inviato di nuovo ora.',
  'identity.edit': 'Modifica',
  'identity.sent.email': 'Apri il link inviato a {value}. Fino ad allora il tuo indirizzo attuale resta attivo.',
  'identity.sent.phone': 'Codice inviato al {value}. Fino ad allora il tuo numero attuale resta attivo.',
  'identity.error.wrongPassword': 'Password errata.',
  'identity.error.unchanged': 'È già il tuo.',
  'identity.error.taken': 'Non disponibile. Scegline un altro.',
  'identity.error.domain': 'Questo fornitore di e-mail non è accettato.',
  'identity.error.code': 'Codice errato.',
  'identity.error.expired': 'Questo codice è scaduto. Invialo di nuovo.',
  'identity.error.noPending': 'Nessuna modifica in sospeso. Ricomincia.',
  'identity.error.invalid': 'Controlla questo campo.',
  'identity.error.signedOut': 'Accedi di nuovo per continuare.',
  'identity.error.rateLimited': 'Troppi tentativi. Riprova più tardi.',
  'identity.error.offline': 'Nessuna connessione. Controlla la rete e riprova.',
  'identity.error.unavailable': 'La modifica non è riuscita. Riprova.',
  'identity.error.nextChange': 'Prossima modifica possibile il {date}.',
} as const satisfies IdentityCatalog;

export default it;
