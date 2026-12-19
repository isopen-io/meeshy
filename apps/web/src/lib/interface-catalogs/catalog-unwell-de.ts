/** « JE NE ME SENS PAS BIEN » (#18749) — les clés `unwell.*`, source française : `catalog-unwell-fr.ts`. */
import type { UnwellCatalog } from '../i18n-unwell-catalog';

const de = {
  'unwell.title': 'Meine Blut-Kontakte benachrichtigen, wenn es mir nicht gut geht',
  'unwell.consent.what': 'Was gesendet wird: ein Hinweis „braucht dich“ und in Meeshy „fühlt sich seit 14:10 nicht gut“. Nie ein freier Text, nie ein Messwert.',
  'unwell.consent.who': 'An wen: an alle deine Blut-Kontakte, jetzige und künftige. Jeden kannst du in seinem Profil ausschließen.',
  'unwell.consent.duration': 'Wie lange: höchstens 12 Stunden oder bis „Mir geht es besser“. Danach wird nichts aufbewahrt.',
  'unwell.consent.server': 'Meeshy sieht dieses Signal, um es zuzustellen: Es ist nicht Ende-zu-Ende-verschlüsselt.',
  'unwell.consent.emergency': 'Im Notfall wähle die 112.',
  'unwell.consent.withdraw': 'Zum Beenden hier ausschalten: Der Status wird bei deinen Blut-Kontakten sofort gelöscht.',
  'unwell.consent.toggle': 'Ich bin einverstanden, meine Blut-Kontakte zu benachrichtigen',
  'unwell.declare': 'Mir geht es nicht gut',
  'unwell.declare.needsConsent': 'Schalte zuerst die Einwilligung oben ein.',
  'unwell.better': 'Mir geht es besser',
  'unwell.sent': 'Deine Blut-Kontakte sind seit {time} benachrichtigt',
  'unwell.sentCount': 'Benachrichtigte Blut-Kontakte: {count}',
  'unwell.betterSent': 'Verstanden: Der Hinweis ist aufgehoben.',
  'unwell.detail.title': 'Fühlt sich nicht gut',
  'unwell.detail.since': 'Fühlt sich seit {time} nicht gut',
  'unwell.announce.declared': '{name} fühlt sich nicht gut',
  'unwell.announce.declaredSomeone': 'Ein Blut-Kontakt fühlt sich nicht gut',
  'unwell.share.title': 'Benachrichtigen, wenn es mir nicht gut geht',
  'unwell.share.explain': '{name} erhält einen Hinweis, wenn du „Mir geht es nicht gut“ sagst.',
  'unwell.share.needsConsent': 'Gib zuerst in deinem Profil deine Einwilligung, unter „Meine Blut-Kontakte benachrichtigen, wenn es mir nicht gut geht“.',
  'unwell.problem.minor': 'Dieser Hinweis ist ab 15 Jahren verfügbar. Um Hilfe zu bitten, schreib einer nahestehenden Person in einer Unterhaltung.',
  'unwell.problem.stale': 'Der Einwilligungstext hat sich geändert: Lies ihn erneut und schalte den Hinweis wieder ein.',
  'unwell.problem.consentRequired': 'Deine Einwilligung ist nötig: Schalte sie oben ein.',
  'unwell.problem.busy': 'Versuche es gleich noch einmal.',
  'unwell.problem.offline': 'Offline: Es wurde nichts gesendet.',
  'unwell.problem.failed': 'Das konnte nicht gespeichert werden.',
} as const satisfies UnwellCatalog;

export default de;
