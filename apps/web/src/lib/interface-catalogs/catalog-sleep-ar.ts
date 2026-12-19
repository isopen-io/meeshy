/** LE SOMMEIL DÉDUIT (#18740) — les clés `sleep.*`, source française : `catalog-sleep-fr.ts`. */
import type { SleepCatalog } from '../i18n-sleep-catalog';

const ar = {
  'sleep.detail.title': 'النوم',
  'sleep.detail.asleep': 'في النوم منذ {time}',
  'sleep.detail.awake': 'في اليقظة منذ {time}',
  'sleep.announce.woke': '{name}: الاستيقاظ عند {time}',
  'sleep.announce.wokeSomeone': 'أحد المقرّبين: الاستيقاظ عند {time}',
  'sleep.share.title': 'مشاركة نومي',
  'sleep.share.explain': 'يرى {name} إن كنت في النوم أو في اليقظة، ومنذ متى.',
  'sleep.share.needsConsent': 'امنح موافقتك أولًا في ملفك الشخصي، ضمن «مشاركة نومي».',
  'sleep.global.title': 'مشاركة نومي',
  'sleep.global.what': 'ما يُشارك: إن كنت في النوم أو في اليقظة، ومنذ متى، مستنتجًا من شحن هاتفك ليلًا.',
  'sleep.global.who': 'مع من: المقرّبون وأهل دمك الذين تفتحها لهم فقط، واحدًا واحدًا.',
  'sleep.global.withdraw': 'لسحبها، أوقفها هنا: يسري ذلك فورًا.',
  'sleep.global.question': 'من أين يأتي ما أشاركه؟',
  'sleep.global.webNote': 'هاتفك يستنتج ذلك وحده. هذا المتصفح لا يقرأ شحنه ولا نشاطه: هنا يمكنك التصحيح فقط.',
  'sleep.global.minor': 'هذه المشاركة متاحة لمن بلغ 15 عامًا فأكثر.',
  'sleep.global.stale': 'تغيّر نص الموافقة: أعد قراءته ثم حاول مجددًا.',
  'sleep.manual.title': 'التصحيح الآن',
  'sleep.manual.asleep': 'سأنام الآن',
  'sleep.manual.awake': 'استيقظت',
  'sleep.manual.sent': 'تم التسجيل.',
  'sleep.settings.failed': 'تعذّر حفظ الإعداد.',
  'sleep.settings.offline': 'غير متصل: لم يُحفظ الإعداد.',
  'sleep.settings.busy': 'حاول مجددًا بعد لحظة.',
} as const satisfies SleepCatalog;

export default ar;
