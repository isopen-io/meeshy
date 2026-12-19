/** LE MODE DE DÉPLACEMENT (#18742) — les clés `motion.*`, source française : `catalog-motion-fr.ts`. */
import type { MotionCatalog } from '../i18n-motion-catalog';

const en = {
  'motion.detail.title': 'On the move',
  'motion.walking.minutes': 'On foot for {count} min',
  'motion.walking.time': 'On foot since {time}',
  'motion.walking.hours': 'On foot for {hours} h {minutes} min',
  'motion.cycling.minutes': 'Cycling for {count} min',
  'motion.cycling.time': 'Cycling since {time}',
  'motion.cycling.hours': 'Cycling for {hours} h {minutes} min',
  'motion.automotive.minutes': 'In a car for {count} min',
  'motion.automotive.time': 'In a car since {time}',
  'motion.automotive.hours': 'In a car for {hours} h {minutes} min',
  'motion.transit.minutes': 'On public transport for {count} min',
  'motion.transit.time': 'On public transport since {time}',
  'motion.transit.hours': 'On public transport for {hours} h {minutes} min',
  'motion.stationary.minutes': 'Still for {count} min',
  'motion.stationary.time': 'Still since {time}',
  'motion.share.title': 'Share how I’m moving',
  'motion.share.explain': '{name} sees whether you’re on foot, cycling, in a car, on public transport or still, and since when. Never where.',
  'motion.share.globalOff': 'Turned off for everyone in your profile.',
  'motion.global.title': 'Share how I’m moving',
  'motion.global.what': 'What is shared: on foot, cycling, in a car, on public transport or still, and since when, read by your phone. Never where.',
  'motion.global.who': 'With whom: only the Blood you open it to, one by one.',
  'motion.global.withdraw': 'To stop, turn it off here: it takes effect at once.',
  'motion.global.question': 'Where does what I share come from?',
  'motion.global.webNote': 'Your phone reads it on its own. This browser doesn’t read how you move.',
  'motion.drive.title': '{name} may be behind the wheel',
  'motion.drive.titleSomeone': 'This person may be behind the wheel',
  'motion.drive.body': 'Their phone shows a car journey, without knowing who is at the wheel.',
  'motion.drive.call': 'Call anyway',
  'motion.drive.cancel': 'Cancel',
  'motion.settings.failed': 'The setting couldn’t be saved.',
  'motion.settings.offline': 'Offline: the setting wasn’t saved.',
  'motion.settings.busy': 'Try again in a moment.',
} as const satisfies MotionCatalog;

export default en;
