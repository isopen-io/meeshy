import type { AccountRecoveryCatalog } from '@/lib/i18n-account-recovery-catalog';

/** Le mot de passe oublié et sa réinitialisation (#10823) — voir `catalog-account-recovery-fr.ts`. */
const de = {
  'recovery.forgot.lead': 'Erhalte einen Link per E-Mail.',
  'recovery.forgot.neverHad': 'Noch nie ein Passwort gehabt?',
  'recovery.forgot.neverHad.text': 'Mit demselben Link kannst du eines erstellen.',
  'recovery.reset.newPassword': 'Neues Passwort',
  'recovery.reset.confirm': 'Passwort bestätigen',
  'recovery.reset.tooShort': 'Passwort zu kurz (mind. {min} Zeichen)',
  'recovery.reset.mismatch': 'Passwörter stimmen nicht überein',
  'recovery.reset.strength.veryWeak': 'Zu schwach',
  'recovery.reset.strength.weak': 'Schwach',
  'recovery.reset.strength.medium': 'Mittel',
  'recovery.reset.strength.good': 'Gut',
  'recovery.reset.strength.strong': 'Stark',
  'recovery.reset.strength.excellent': 'Ausgezeichnet',
  'recovery.reset.submit': 'Passwort speichern',
  'recovery.reset.submit.busy': 'Wird gespeichert…',
  'recovery.reset.invalid.title': 'Ungültiger oder abgelaufener Link',
  'recovery.reset.invalid.text': 'Fordere einen neuen Link an, um dein Passwort festzulegen.',
  'recovery.reset.invalid.action': 'Neuen Link anfordern',
  'recovery.reset.done.title': 'Passwort gespeichert',
  'recovery.reset.code': 'Bestätigungscode',
  'recovery.reset.code.lead': 'Gib den 6-stelligen Code aus deiner Authenticator-App ein.',
  'recovery.reset.error.codeRequired': 'Dieses Konto ist geschützt: Gib den Bestätigungscode aus deiner Authenticator-App ein.',
  'recovery.reset.error.codeInvalid': 'Falscher Bestätigungscode.',
  'recovery.reset.error.weak': 'Dieses Passwort ist zu leicht zu erraten. Wähle ein längeres oder weniger vorhersehbares.',
  'recovery.reset.error.reused': 'Du hast dieses Passwort kürzlich verwendet. Wähle ein anderes.',
  'recovery.reset.error.rateLimited': 'Zu viele Versuche. Warte ein paar Minuten, bevor du es erneut versuchst.',
  'recovery.reset.error.locked': 'Dieses Konto ist vorübergehend gesperrt. Wende dich an den Support.',
  'recovery.reset.exhausted.title': 'Zu viele falsche Codes',
  'recovery.reset.exhausted.text': 'Zu deiner Sicherheit wurde dieser Link deaktiviert. Fordere einen neuen an.',
  'recovery.account.missing': 'Dein Konto hat noch kein Passwort. Erstelle eines, um fortzufahren.',
  'recovery.account.linkSent': 'Link per E-Mail gesendet. Komm hierher zurück, sobald das Passwort gewählt ist.',
} satisfies AccountRecoveryCatalog;

export default de;
