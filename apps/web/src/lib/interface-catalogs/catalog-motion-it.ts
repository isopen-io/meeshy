/** LE MODE DE DÉPLACEMENT (#18742) — les clés `motion.*`, source française : `catalog-motion-fr.ts`. */
import type { MotionCatalog } from '../i18n-motion-catalog';

const it = {
  'motion.detail.title': 'Spostamenti',
  'motion.walking.minutes': 'A piedi da {count} min',
  'motion.walking.time': 'A piedi dalle {time}',
  'motion.walking.hours': 'A piedi da {hours} h {minutes} min',
  'motion.cycling.minutes': 'In bici da {count} min',
  'motion.cycling.time': 'In bici dalle {time}',
  'motion.cycling.hours': 'In bici da {hours} h {minutes} min',
  'motion.automotive.minutes': 'In auto da {count} min',
  'motion.automotive.time': 'In auto dalle {time}',
  'motion.automotive.hours': 'In auto da {hours} h {minutes} min',
  'motion.transit.minutes': 'Sui mezzi pubblici da {count} min',
  'motion.transit.time': 'Sui mezzi pubblici dalle {time}',
  'motion.transit.hours': 'Sui mezzi pubblici da {hours} h {minutes} min',
  'motion.stationary.minutes': 'Senza spostamenti da {count} min',
  'motion.stationary.time': 'Senza spostamenti dalle {time}',
  'motion.share.title': 'Condividi come mi sposto',
  'motion.share.explain': '{name} vede se sei a piedi, in bici, in auto, sui mezzi pubblici o senza spostamenti, e da quando. Mai dove.',
  'motion.share.globalOff': 'Disattivato per tutti nel tuo profilo.',
  'motion.global.title': 'Condividi come mi sposto',
  'motion.global.what': 'Cosa si condivide: a piedi, in bici, in auto, sui mezzi pubblici o senza spostamenti, e da quando, letto dal tuo telefono. Mai dove.',
  'motion.global.who': 'Con chi: solo il Sangue a cui lo apri, uno per uno.',
  'motion.global.withdraw': 'Per fermarlo, disattivalo qui: è immediato.',
  'motion.global.question': 'Da dove viene ciò che condivido?',
  'motion.global.webNote': 'Il tuo telefono lo legge da solo. Questo browser non legge i tuoi spostamenti.',
  'motion.drive.title': '{name} potrebbe essere alla guida',
  'motion.drive.titleSomeone': 'Questa persona potrebbe essere alla guida',
  'motion.drive.body': 'Il telefono indica un tragitto in auto, senza sapere chi è alla guida.',
  'motion.drive.call': 'Chiama comunque',
  'motion.drive.cancel': 'Annulla',
  'motion.settings.failed': 'Non è stato possibile salvare l’impostazione.',
  'motion.settings.offline': 'Offline: l’impostazione non è stata salvata.',
  'motion.settings.busy': 'Riprova tra un istante.',
} as const satisfies MotionCatalog;

export default it;
