/** MES PAS DU JOUR (#18750) — les clés `steps.*`, source française : `catalog-steps-fr.ts`. */
import type { StepsCatalog } from '../i18n-steps-catalog';

const ar = {
  'steps.title': 'مشاركة خطواتي اليومية',
  'steps.consent.what': 'ما يُرسل: عدد الخطوات ومسافة اليوم، مقرَّبة (إلى أقرب مئة خطوة، وإلى أقرب 100 م). لا مسار أبدًا، ولا موقع أبدًا، ولا سجلّ ساعة بساعة.',
  'steps.consent.who': 'إلى من: إلى جميع أفراد عائلتك، الحاليين واللاحقين. يمكن استبعاد كل واحد من صفحته.',
  'steps.consent.duration': 'إلى متى: اليوم فقط. تُمحى الخطوات بعد منتصف الليل بقليل، ولا يُحفظ شيء بعد ذلك.',
  'steps.consent.server': 'يرى Meeshy هذه الأرقام لينقلها: فهي غير مشفّرة من طرف إلى طرف.',
  'steps.consent.source': 'يعدّها تطبيق Meeshy على هاتفك، وليس هذا المتصفح أبدًا. وهي ليست قياسًا طبيًا.',
  'steps.consent.withdraw': 'للإيقاف، أطفئه هنا: تُمحى خطواتك فورًا لدى أفراد عائلتك.',
  'steps.consent.toggle': 'أوافق على مشاركة خطواتي اليومية',
  'steps.detail.title': 'خطوات اليوم',
  'steps.today': '{steps} خطوة اليوم',
  'steps.todayWithDistance': '{steps} خطوة · {distance} اليوم',
  'steps.spoken': '{name}: {steps} خطوة اليوم',
  'steps.spokenWithDistance': '{name}: {steps} خطوة اليوم، {distance}',
  'steps.share.title': 'مشاركة خطواتي اليومية مع {name}',
  'steps.share.needsConsent': 'امنح موافقتك أولًا في ملفك الشخصي، تحت «مشاركة خطواتي اليومية».',
  'steps.problem.minor': 'هذه المشاركة مخصّصة لمن هم في الخامسة عشرة فما فوق.',
  'steps.problem.stale': 'تغيّر نص الموافقة: أعد قراءته، ثم أعد تفعيل المشاركة.',
  'steps.problem.busy': 'أعد المحاولة بعد لحظة.',
  'steps.problem.offline': 'لا اتصال: لم يُحفظ شيء.',
  'steps.problem.failed': 'تعذّر الحفظ.',
} as const satisfies StepsCatalog;

export default ar;
