/** LE SOMMEIL DÉDUIT (#18740) — les clés `sleep.*`, source française : `catalog-sleep-fr.ts`. */
import type { SleepCatalog } from '../i18n-sleep-catalog';

const en = {
  'sleep.detail.title': 'Sleep',
  'sleep.detail.asleep': 'Asleep since {time}',
  'sleep.detail.awake': 'Awake since {time}',
  'sleep.announce.woke': '{name} woke up at {time}',
  'sleep.announce.wokeSomeone': 'A Close one woke up at {time}',
  'sleep.share.title': 'Share my sleep',
  'sleep.share.explain': '{name} sees whether you are asleep or awake, and since when.',
  'sleep.share.needsConsent': 'First give your consent in your profile, under “Share my sleep”.',
  'sleep.global.title': 'Share my sleep',
  'sleep.global.what': 'What is shared: whether you are asleep or awake, and since when, inferred from your phone charging at night.',
  'sleep.global.who': 'With whom: only the Close ones and Blood you open it to, one by one.',
  'sleep.global.withdraw': 'To withdraw it, turn it off here: it takes effect at once.',
  'sleep.global.question': 'Where does what I share come from?',
  'sleep.global.webNote': 'Your phone infers it on its own. This browser reads neither its charging nor its activity: here you can only correct it.',
  'sleep.global.minor': 'This sharing is only for people aged 15 and over.',
  'sleep.global.stale': 'The consent text has changed: read it again, then retry.',
  'sleep.manual.title': 'Correct it now',
  'sleep.manual.asleep': 'I’m asleep',
  'sleep.manual.awake': 'I’m awake',
  'sleep.manual.sent': 'Noted.',
  'sleep.settings.failed': 'The setting couldn’t be saved.',
  'sleep.settings.offline': 'Offline: the setting wasn’t saved.',
  'sleep.settings.busy': 'Try again in a moment.',
} as const satisfies SleepCatalog;

export default en;
