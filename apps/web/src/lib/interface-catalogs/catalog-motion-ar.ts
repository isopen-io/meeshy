/** LE MODE DE DÉPLACEMENT (#18742) — les clés `motion.*`, source française : `catalog-motion-fr.ts`. */
import type { MotionCatalog } from '../i18n-motion-catalog';

const ar = {
  'motion.detail.title': 'التنقّل',
  'motion.walking.minutes': 'سيرًا على الأقدام منذ {count} د',
  'motion.walking.time': 'سيرًا على الأقدام منذ {time}',
  'motion.walking.hours': 'سيرًا على الأقدام منذ {hours} س {minutes} د',
  'motion.cycling.minutes': 'على الدراجة منذ {count} د',
  'motion.cycling.time': 'على الدراجة منذ {time}',
  'motion.cycling.hours': 'على الدراجة منذ {hours} س {minutes} د',
  'motion.automotive.minutes': 'في السيارة منذ {count} د',
  'motion.automotive.time': 'في السيارة منذ {time}',
  'motion.automotive.hours': 'في السيارة منذ {hours} س {minutes} د',
  'motion.transit.minutes': 'في وسائل النقل منذ {count} د',
  'motion.transit.time': 'في وسائل النقل منذ {time}',
  'motion.transit.hours': 'في وسائل النقل منذ {hours} س {minutes} د',
  'motion.stationary.minutes': 'دون حركة منذ {count} د',
  'motion.stationary.time': 'دون حركة منذ {time}',
  'motion.share.title': 'مشاركة طريقة تنقّلي',
  'motion.share.explain': 'يظهر لـ{name} إن كنت سيرًا على الأقدام أو على الدراجة أو في السيارة أو في وسائل النقل أو دون حركة، ومنذ متى. دون المكان أبدًا.',
  'motion.share.globalOff': 'متوقف للجميع في ملفك الشخصي.',
  'motion.global.title': 'مشاركة طريقة تنقّلي',
  'motion.global.what': 'ما يُشارك: سيرًا على الأقدام أو على الدراجة أو في السيارة أو في وسائل النقل أو دون حركة، ومنذ متى، كما يقرؤه هاتفك. دون المكان أبدًا.',
  'motion.global.who': 'مع من: أهل دمك الذين تفتحها لهم فقط، واحدًا واحدًا.',
  'motion.global.withdraw': 'لإيقافها، أوقفها هنا: يسري ذلك فورًا.',
  'motion.global.question': 'من أين يأتي ما أشاركه؟',
  'motion.global.webNote': 'هاتفك يقرأ ذلك وحده. هذا المتصفح لا يقرأ تنقّلاتك.',
  'motion.drive.title': '{name}: ربما خلف المقود',
  'motion.drive.titleSomeone': 'ربما خلف المقود',
  'motion.drive.body': 'يشير الهاتف إلى رحلة بالسيارة، دون معرفة من يمسك المقود.',
  'motion.drive.call': 'الاتصال على أي حال',
  'motion.drive.cancel': 'إلغاء',
  'motion.settings.failed': 'تعذّر حفظ الإعداد.',
  'motion.settings.offline': 'غير متصل: لم يُحفظ الإعداد.',
  'motion.settings.busy': 'حاول مجددًا بعد لحظة.',
} as const satisfies MotionCatalog;

export default ar;
