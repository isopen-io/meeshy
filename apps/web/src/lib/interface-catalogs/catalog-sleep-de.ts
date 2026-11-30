/** LE SOMMEIL DÉDUIT (#18740) — les clés `sleep.*`, source française : `catalog-sleep-fr.ts`. */
import type { SleepCatalog } from '../i18n-sleep-catalog';

const de = {
  'sleep.detail.title': 'Schlaf',
  'sleep.detail.asleep': 'Schläft seit {time}',
  'sleep.detail.awake': 'Wach seit {time}',
  'sleep.announce.woke': '{name}: um {time} aufgewacht',
  'sleep.announce.wokeSomeone': 'Eine nahestehende Person: um {time} aufgewacht',
  'sleep.share.title': 'Meinen Schlaf teilen',
  'sleep.share.explain': '{name} sieht, ob du schläfst oder wach bist, und seit wann.',
  'sleep.share.needsConsent': 'Gib zuerst in deinem Profil unter „Meinen Schlaf teilen“ deine Zustimmung.',
  'sleep.global.title': 'Meinen Schlaf teilen',
  'sleep.global.what': 'Was geteilt wird: ob du schläfst oder wach bist, und seit wann – abgeleitet vom nächtlichen Laden deines Telefons.',
  'sleep.global.who': 'Mit wem: nur mit den Nahestehenden und deinem Blut, denen du es einzeln öffnest.',
  'sleep.global.withdraw': 'Zum Zurücknehmen hier ausschalten: Es wirkt sofort.',
  'sleep.global.question': 'Woher kommt, was ich teile?',
  'sleep.global.webNote': 'Dein Telefon leitet es selbst ab. Dieser Browser liest weder sein Laden noch seine Aktivität: Hier kannst du nur korrigieren.',
  'sleep.global.minor': 'Dieses Teilen ist erst ab 15 Jahren möglich.',
  'sleep.global.stale': 'Der Text der Zustimmung hat sich geändert: Lies ihn erneut und versuche es dann noch einmal.',
  'sleep.manual.title': 'Jetzt korrigieren',
  'sleep.manual.asleep': 'Ich schlafe',
  'sleep.manual.awake': 'Ich bin wach',
  'sleep.manual.sent': 'Notiert.',
  'sleep.settings.failed': 'Die Einstellung konnte nicht gespeichert werden.',
  'sleep.settings.offline': 'Offline: Die Einstellung wurde nicht gespeichert.',
  'sleep.settings.busy': 'Versuche es gleich noch einmal.',
} as const satisfies SleepCatalog;

export default de;
