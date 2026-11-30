/** L'HEURE LOCALE D'UN AMI (#18739) — les clés `localTime.*`, source française : `catalog-local-time-fr.ts`. */
import type { LocalTimeCatalog } from '../i18n-local-time-catalog';

const ar = {
  'localTime.headline': 'الساعة {time} عند {name}',
  'localTime.detail.title': 'التوقيت المحلي',
  'localTime.detail.value': '{time} ({offset})',
  'localTime.announce.changed': 'أصبح {name} على توقيت {city}',
  'localTime.announce.changedSomeone': 'أصبح أحد أصدقائك على توقيت {city}',
  'localTime.global.short': 'مشاركة توقيتي المحلي مع أصدقائي',
  'localTime.settings.failed': 'تعذّر حفظ الإعداد.',
  'localTime.settings.offline': 'غير متصل: لم يُحفظ الإعداد.',
} as const satisfies LocalTimeCatalog;

export default ar;
