import type { PhoneRecoveryCatalog } from '@/lib/i18n-phone-recovery-catalog';

/** Récupérer son compte par téléphone, reprendre son numéro — voir `catalog-phone-recovery-fr.ts`. */
const ar = {
  'phoneRecovery.lead': 'استلم رمزًا عبر رسالة نصية.',
  'phoneRecovery.find': 'العثور على حسابي',
  'phoneRecovery.found': 'تم العثور على الحساب. اكتب اسم المستخدم والبريد كاملين لاستلام الرمز.',
  'phoneRecovery.found.username': 'اسم المستخدم',
  'phoneRecovery.found.email': 'البريد الإلكتروني',
  'phoneRecovery.found.submit': 'استلام الرمز',
  'phoneRecovery.sent': 'أُرسل الرمز برسالة نصية إلى {phone}.',
  'phoneRecovery.code': 'الرمز المستلم عبر رسالة نصية',
  'phoneRecovery.verify': 'تحقّق',
  'phoneRecovery.resend': 'إعادة إرسال الرمز',
  'phoneRecovery.resent': 'أُعيد إرسال الرمز.',
  'phoneRecovery.restart': 'تغيير الرقم',
  'phoneRecovery.working': 'لحظة…',
  'phoneRecovery.error.notFound': 'لا يمكن استرداد أي حساب بهذا الرقم.',
  'phoneRecovery.error.mismatch': 'هذه المعلومات لا تطابق هذا الحساب.',
  'phoneRecovery.error.exhausted': 'محاولات كثيرة. انتظر {delay} قبل البدء من جديد.',
  'phoneRecovery.error.code': 'الرمز غير صحيح أو منتهي الصلاحية.',
  'phoneRecovery.error.expired': 'انتهت صلاحية الطلب. ابدأ من جديد.',
  'phoneRecovery.error.rateLimited': 'محاولات كثيرة. أعد المحاولة لاحقًا.',
  'phoneRecovery.error.offline': 'لا يوجد اتصال. تحقّق من الشبكة وأعد المحاولة.',
  'phoneRecovery.error.failed': 'لم ينجح ذلك. أعد المحاولة.',
  'phoneRecovery.transfer.title': 'هذا الرقم مرتبط بحساب آخر',
  'phoneRecovery.transfer.body': 'إذا كان لك، فأثبت ذلك برسالة نصية. لن يبقى هذا الرقم للحساب الآخر لتسجيل الدخول، وسيُخطر صاحبه.',
  'phoneRecovery.transfer.action': 'استعادة هذا الرقم',
  'phoneRecovery.transfer.signIn': 'هذا حسابي: تسجيل الدخول',
  'phoneRecovery.transfer.otherNumber': 'إدخال رقم آخر',
  'phoneRecovery.transfer.claim': 'لا يمكن أن يرافق رقم مستعاد عنوانًا مستخدمًا من قبل. أدخل عنوانًا آخر.',
  'phoneRecovery.transfer.notMoved': 'أُنشئ حسابك، لكن تعذّرت استعادة هذا الرقم.',
  'phoneRecovery.transfer.addNumber': 'إضافة رقمي',
  'phoneRecovery.transfer.continue': 'متابعة',
} as const satisfies PhoneRecoveryCatalog;

export default ar;
