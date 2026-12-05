/** « JE NE ME SENS PAS BIEN » (#18749) — les clés `unwell.*`, source française : `catalog-unwell-fr.ts`. */
import type { UnwellCatalog } from '../i18n-unwell-catalog';

const ar = {
  'unwell.title': 'تنبيه أفراد عائلتي إذا لم أكن بخير',
  'unwell.consent.what': 'ما يُرسَل: تنبيه «يحتاج إليك»، ثم في Meeshy «ليس بخير منذ 14:10». لا نص حر أبدًا، ولا أي قياس.',
  'unwell.consent.who': 'إلى من: إلى جميع أفراد عائلتك، الحاليين واللاحقين. يمكن استبعاد كل واحد من صفحته.',
  'unwell.consent.duration': 'إلى متى: 12 ساعة على الأكثر، أو حتى «أنا أفضل الآن». لا يُحفظ شيء بعد ذلك.',
  'unwell.consent.server': 'يرى Meeshy هذه الإشارة لإيصالها: إنها غير مشفّرة من طرف إلى طرف.',
  'unwell.consent.emergency': 'في حالة الطوارئ، اتصل بالرقم 112.',
  'unwell.consent.withdraw': 'للإيقاف، عطّله هنا: تُمحى الحالة فورًا لدى أفراد عائلتك.',
  'unwell.consent.toggle': 'أوافق على تنبيه أفراد عائلتي',
  'unwell.declare': 'لست بخير',
  'unwell.declare.needsConsent': 'فعّل الموافقة أعلاه أولًا.',
  'unwell.better': 'أنا أفضل الآن',
  'unwell.sent': 'تم تنبيه أفراد عائلتك منذ {time}',
  'unwell.sentCount': 'أفراد العائلة المنبَّهون: {count}',
  'unwell.betterSent': 'تم: رُفع التنبيه.',
  'unwell.detail.title': 'ليس بخير',
  'unwell.detail.since': 'ليس بخير منذ {time}',
  'unwell.announce.declared': '{name} ليس بخير',
  'unwell.announce.declaredSomeone': 'أحد أفراد عائلتك ليس بخير',
  'unwell.share.title': 'التنبيه إذا لم أكن بخير',
  'unwell.share.explain': 'يتلقى {name} تنبيهًا عندما تقول «لست بخير».',
  'unwell.share.needsConsent': 'امنح موافقتك أولًا في ملفك الشخصي، ضمن «تنبيه أفراد عائلتي إذا لم أكن بخير».',
  'unwell.problem.minor': 'هذا التنبيه متاح لمن بلغ 15 عامًا فأكثر. لطلب المساعدة، اكتب إلى شخص مقرّب في محادثة.',
  'unwell.problem.stale': 'تغيّر نص الموافقة: أعد قراءته ثم فعّل التنبيه من جديد.',
  'unwell.problem.consentRequired': 'موافقتك مطلوبة: فعّلها أعلاه.',
  'unwell.problem.busy': 'أعد المحاولة بعد لحظة.',
  'unwell.problem.offline': 'غير متصل: لم يُرسَل شيء.',
  'unwell.problem.failed': 'تعذّر الحفظ.',
} as const satisfies UnwellCatalog;

export default ar;
