/** MES PAS DU JOUR (#18750) — les clés `steps.*`, source française : `catalog-steps-fr.ts`. */
import type { StepsCatalog } from '../i18n-steps-catalog';

const de = {
  'steps.title': 'Meine Schritte des Tages teilen',
  'steps.consent.what': 'Was gesendet wird: die Schrittzahl und die Strecke des Tages, gerundet (auf hundert Schritte, auf 100 m). Nie eine Route, nie ein Standort, nie ein Stundenverlauf.',
  'steps.consent.who': 'An wen: an alle deine Blut-Kontakte, jetzige und künftige. Jeden kannst du in seinem Profil ausschließen.',
  'steps.consent.duration': 'Wie lange: nur für den Tag. Die Schritte werden kurz nach Mitternacht gelöscht; darüber hinaus wird nichts gespeichert.',
  'steps.consent.server': 'Meeshy sieht diese Zahlen, um sie zu übermitteln: Sie sind nicht Ende-zu-Ende-verschlüsselt.',
  'steps.consent.source': 'Sie werden von der Meeshy-App auf deinem Telefon gezählt, nie von diesem Browser. Das ist keine medizinische Messung.',
  'steps.consent.withdraw': 'Zum Beenden hier ausschalten: Deine Schritte werden bei deinen Blut-Kontakten sofort gelöscht.',
  'steps.consent.toggle': 'Ich stimme zu, meine Schritte des Tages zu teilen',
  'steps.detail.title': 'Schritte heute',
  'steps.today': '{steps} Schritte heute',
  'steps.todayWithDistance': '{steps} Schritte · {distance} heute',
  'steps.spoken': '{name} ist heute {steps} Schritte gegangen',
  'steps.spokenWithDistance': '{name} ist heute {steps} Schritte gegangen, {distance}',
  'steps.share.title': 'Meine Schritte des Tages mit {name} teilen',
  'steps.share.needsConsent': 'Gib zuerst in deinem Profil deine Zustimmung, unter „Meine Schritte des Tages teilen“.',
  'steps.problem.minor': 'Dieses Teilen ist Personen ab 15 Jahren vorbehalten.',
  'steps.problem.stale': 'Der Text der Zustimmung hat sich geändert: Lies ihn erneut und aktiviere das Teilen wieder.',
  'steps.problem.busy': 'Versuche es gleich noch einmal.',
  'steps.problem.offline': 'Offline: Nichts wurde gespeichert.',
  'steps.problem.failed': 'Das konnte nicht gespeichert werden.',
} as const satisfies StepsCatalog;

export default de;
