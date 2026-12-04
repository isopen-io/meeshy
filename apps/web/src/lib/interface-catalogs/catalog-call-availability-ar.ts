/** « DISPO POUR UN APPEL » (#18743) — les clés `callAvailability.*`, source française : `catalog-call-availability-fr.ts`. */
import type { CallAvailabilityCatalog } from '../i18n-call-availability-catalog';

const ar = {
  'callAvailability.title': 'أستقبل المكالمات',
  'callAvailability.explain': 'يراه أصدقاؤك، ويمكن استبعاد أي منهم من بطاقته. ينطفئ من تلقاء نفسه.',
  'callAvailability.hour': 'ساعة واحدة',
  'callAvailability.hour.label': 'أستقبل المكالمات لمدة ساعة',
  'callAvailability.evening': 'هذا المساء',
  'callAvailability.evening.label': 'أستقبل المكالمات حتى منتصف الليل',
  'callAvailability.mine': 'المكالمات مفتوحة حتى {time}',
  'callAvailability.stop': 'إيقاف استقبال المكالمات',
  'callAvailability.stopped': 'لم تعد المكالمات مفتوحة.',
  'callAvailability.until': 'يمكن الاتصال حتى {time}',
  'callAvailability.announce': 'يمكنك الاتصال بـ{name} الآن',
  'callAvailability.announceSomeone': 'يمكنك الاتصال بأحد أصدقائك الآن',
  'callAvailability.share.title': 'إظهار الوقت الذي أستقبل فيه المكالمات',
  'callAvailability.share.explain': 'عند الإيقاف، لن يرى {name} متى تستقبل المكالمات.',
  'callAvailability.problem.busy': 'أعد المحاولة بعد لحظة.',
  'callAvailability.problem.offline': 'غير متصل: لم يُحفظ شيء.',
  'callAvailability.problem.failed': 'تعذّر الحفظ.',
} as const satisfies CallAvailabilityCatalog;

export default ar;
