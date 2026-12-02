/** LE MODE DE DÉPLACEMENT (#18742) — les clés `motion.*`, source française : `catalog-motion-fr.ts`. */
import type { MotionCatalog } from '../i18n-motion-catalog';

const de = {
  'motion.detail.title': 'Unterwegs',
  'motion.walking.minutes': 'Zu Fuß seit {count} Min.',
  'motion.walking.time': 'Zu Fuß seit {time}',
  'motion.walking.hours': 'Zu Fuß seit {hours} Std. {minutes} Min.',
  'motion.cycling.minutes': 'Mit dem Rad seit {count} Min.',
  'motion.cycling.time': 'Mit dem Rad seit {time}',
  'motion.cycling.hours': 'Mit dem Rad seit {hours} Std. {minutes} Min.',
  'motion.automotive.minutes': 'Im Auto seit {count} Min.',
  'motion.automotive.time': 'Im Auto seit {time}',
  'motion.automotive.hours': 'Im Auto seit {hours} Std. {minutes} Min.',
  'motion.transit.minutes': 'Mit Bus oder Bahn seit {count} Min.',
  'motion.transit.time': 'Mit Bus oder Bahn seit {time}',
  'motion.transit.hours': 'Mit Bus oder Bahn seit {hours} Std. {minutes} Min.',
  'motion.stationary.minutes': 'Ohne Bewegung seit {count} Min.',
  'motion.stationary.time': 'Ohne Bewegung seit {time}',
  'motion.share.title': 'Teilen, wie ich unterwegs bin',
  'motion.share.explain': '{name} sieht, ob du zu Fuß, mit dem Rad, im Auto, mit Bus oder Bahn oder ohne Bewegung bist, und seit wann. Nie wo.',
  'motion.share.globalOff': 'In deinem Profil für alle ausgeschaltet.',
  'motion.global.title': 'Teilen, wie ich unterwegs bin',
  'motion.global.what': 'Was geteilt wird: zu Fuß, mit dem Rad, im Auto, mit Bus oder Bahn oder ohne Bewegung, und seit wann, von deinem Telefon gelesen. Nie wo.',
  'motion.global.who': 'Mit wem: nur mit deinem Blut, dem du es einzeln öffnest.',
  'motion.global.withdraw': 'Zum Beenden hier ausschalten: Es wirkt sofort.',
  'motion.global.question': 'Woher kommt, was ich teile?',
  'motion.global.webNote': 'Dein Telefon liest es selbst. Dieser Browser liest nicht, wie du unterwegs bist.',
  'motion.drive.title': '{name} sitzt vielleicht am Steuer',
  'motion.drive.titleSomeone': 'Diese Person sitzt vielleicht am Steuer',
  'motion.drive.body': 'Das Telefon zeigt eine Autofahrt an, ohne zu wissen, wer am Steuer sitzt.',
  'motion.drive.call': 'Trotzdem anrufen',
  'motion.drive.cancel': 'Abbrechen',
  'motion.settings.failed': 'Die Einstellung konnte nicht gespeichert werden.',
  'motion.settings.offline': 'Offline: Die Einstellung wurde nicht gespeichert.',
  'motion.settings.busy': 'Versuche es gleich noch einmal.',
} as const satisfies MotionCatalog;

export default de;
