import type { IdentityCatalog } from '@/lib/i18n-identity-catalog';

/** Changer de pseudo, d’adresse ou de numéro — voir `catalog-identity-fr.ts`. */
const de = {
  'identity.username.title': 'Benutzernamen ändern',
  'identity.username.new': 'Neuer Benutzername',
  'identity.username.rule': '{min} bis {max} Zeichen: Buchstaben ohne Akzent, Ziffern, - und _. Eine Änderung alle 30 Tage.',
  'identity.email.title': 'E-Mail-Adresse ändern',
  'identity.email.new': 'Neue E-Mail-Adresse',
  'identity.phone.title': 'Nummer ändern',
  'identity.phone.new': 'Neue Nummer',
  'identity.phone.hint': 'Mit Landesvorwahl, zum Beispiel +49.',
  'identity.password': 'Aktuelles Passwort',
  'identity.password.forgot': 'Passwort vergessen?',
  'identity.send.email': 'Link senden',
  'identity.send.phone': 'Code senden',
  'identity.code': 'Per SMS erhaltener Code',
  'identity.verify': 'Bestätigen',
  'identity.resend': 'Erneut senden',
  'identity.resent': 'Soeben erneut gesendet.',
  'identity.edit': 'Ändern',
  'identity.sent.email': 'Öffne den an {value} gesendeten Link. Bis dahin bleibt deine aktuelle Adresse bestehen.',
  'identity.sent.phone': 'Code an {value} gesendet. Bis dahin bleibt deine aktuelle Nummer bestehen.',
  'identity.error.wrongPassword': 'Falsches Passwort.',
  'identity.error.unchanged': 'Das ist bereits deins.',
  'identity.error.taken': 'Nicht verfügbar. Wähle etwas anderes.',
  'identity.error.domain': 'Dieser E-Mail-Anbieter wird nicht akzeptiert.',
  'identity.error.code': 'Falscher Code.',
  'identity.error.expired': 'Dieser Code ist abgelaufen. Sende ihn erneut.',
  'identity.error.noPending': 'Keine Änderung ausstehend. Beginne von vorn.',
  'identity.error.invalid': 'Überprüfe dieses Feld.',
  'identity.error.signedOut': 'Melde dich erneut an, um fortzufahren.',
  'identity.error.rateLimited': 'Zu viele Versuche. Versuche es später erneut.',
  'identity.error.offline': 'Keine Verbindung. Prüfe dein Netz und versuche es erneut.',
  'identity.error.unavailable': 'Die Änderung hat nicht geklappt. Versuche es erneut.',
  'identity.error.nextChange': 'Nächste Änderung möglich am {date}.',
} as const satisfies IdentityCatalog;

export default de;
