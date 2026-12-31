import type { PhoneRecoveryCatalog } from '@/lib/i18n-phone-recovery-catalog';

/** Récupérer son compte par téléphone, reprendre son numéro — voir `catalog-phone-recovery-fr.ts`. */
const de = {
  'phoneRecovery.lead': 'Erhalte einen Code per SMS.',
  'phoneRecovery.find': 'Mein Konto finden',
  'phoneRecovery.found': 'Konto gefunden. Gib den vollständigen Benutzernamen und die E-Mail-Adresse ein, um den Code zu erhalten.',
  'phoneRecovery.found.username': 'Benutzername',
  'phoneRecovery.found.email': 'E-Mail-Adresse',
  'phoneRecovery.found.submit': 'Code erhalten',
  'phoneRecovery.sent': 'Code per SMS an {phone} gesendet.',
  'phoneRecovery.code': 'Per SMS erhaltener Code',
  'phoneRecovery.verify': 'Bestätigen',
  'phoneRecovery.resend': 'Code erneut senden',
  'phoneRecovery.resent': 'Code erneut gesendet.',
  'phoneRecovery.restart': 'Nummer ändern',
  'phoneRecovery.working': 'Einen Moment…',
  'phoneRecovery.error.notFound': 'Mit dieser Nummer kann kein Konto wiederhergestellt werden.',
  'phoneRecovery.error.mismatch': 'Diese Angaben passen nicht zu diesem Konto.',
  'phoneRecovery.error.exhausted': 'Zu viele Versuche. Wartezeit bis zum nächsten Versuch: {delay}.',
  'phoneRecovery.error.code': 'Falscher oder abgelaufener Code.',
  'phoneRecovery.error.expired': 'Die Anfrage ist abgelaufen. Beginne von vorn.',
  'phoneRecovery.error.rateLimited': 'Zu viele Versuche. Versuche es später erneut.',
  'phoneRecovery.error.offline': 'Keine Verbindung. Prüfe dein Netz und versuche es erneut.',
  'phoneRecovery.error.failed': 'Das hat nicht geklappt. Versuche es erneut.',
  'phoneRecovery.transfer.title': 'Diese Nummer gehört zu einem anderen Konto',
  'phoneRecovery.transfer.body': 'Wenn sie dir gehört, beweise es per SMS. Das andere Konto kann sich dann nicht mehr mit dieser Nummer anmelden, und sein Inhaber wird benachrichtigt.',
  'phoneRecovery.transfer.action': 'Nummer zurückholen',
  'phoneRecovery.transfer.signIn': 'Das ist mein Konto: anmelden',
  'phoneRecovery.transfer.otherNumber': 'Andere Nummer eingeben',
  'phoneRecovery.transfer.claim': 'Eine zurückgeholte Nummer kann nicht mit einer bereits verwendeten Adresse kombiniert werden. Gib eine andere Adresse ein.',
  'phoneRecovery.transfer.notMoved': 'Dein Konto ist erstellt, aber diese Nummer konnte nicht zurückgeholt werden.',
  'phoneRecovery.transfer.addNumber': 'Meine Nummer hinzufügen',
  'phoneRecovery.transfer.continue': 'Weiter',
} as const satisfies PhoneRecoveryCatalog;

export default de;
