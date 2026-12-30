import type { IdentityCatalog } from '@/lib/i18n-identity-catalog';

/** Changer de pseudo, d’adresse ou de numéro — voir `catalog-identity-fr.ts`. */
const ar = {
  'identity.username.title': 'تغيير اسم المستخدم',
  'identity.username.new': 'اسم المستخدم الجديد',
  'identity.username.rule': 'من {min} إلى {max} حرفًا: أحرف لاتينية بلا علامات، أرقام، - و_. تغيير واحد كل 30 يومًا.',
  'identity.email.title': 'تغيير البريد الإلكتروني',
  'identity.email.new': 'البريد الإلكتروني الجديد',
  'identity.phone.title': 'تغيير الرقم',
  'identity.phone.new': 'الرقم الجديد',
  'identity.phone.hint': 'مع رمز البلد، مثل ‎+212.',
  'identity.password': 'كلمة المرور الحالية',
  'identity.password.forgot': 'نسيت كلمة المرور؟',
  'identity.send.email': 'إرسال الرابط',
  'identity.send.phone': 'إرسال الرمز',
  'identity.code': 'الرمز المستلم عبر رسالة نصية',
  'identity.verify': 'تحقّق',
  'identity.resend': 'إعادة الإرسال',
  'identity.resent': 'أُعيد الإرسال الآن.',
  'identity.edit': 'تعديل',
  'identity.sent.email': 'افتح الرابط المرسل إلى {value}. حتى ذلك الحين يبقى عنوانك الحالي ساريًا.',
  'identity.sent.phone': 'أُرسل الرمز إلى {value}. حتى ذلك الحين يبقى رقمك الحالي ساريًا.',
  'identity.error.wrongPassword': 'كلمة المرور غير صحيحة.',
  'identity.error.unchanged': 'هذا لك بالفعل.',
  'identity.error.taken': 'غير متاح. اختر غيره.',
  'identity.error.domain': 'مزوّد البريد هذا غير مقبول.',
  'identity.error.code': 'الرمز غير صحيح.',
  'identity.error.expired': 'انتهت صلاحية هذا الرمز. أعد إرساله.',
  'identity.error.noPending': 'لا يوجد تغيير معلّق. ابدأ من جديد.',
  'identity.error.invalid': 'تحقّق من هذا الحقل.',
  'identity.error.signedOut': 'سجّل الدخول من جديد للمتابعة.',
  'identity.error.rateLimited': 'محاولات كثيرة. أعد المحاولة لاحقًا.',
  'identity.error.offline': 'لا يوجد اتصال. تحقّق من الشبكة وأعد المحاولة.',
  'identity.error.unavailable': 'لم يكتمل التغيير. أعد المحاولة.',
  'identity.error.nextChange': 'التغيير التالي ممكن في {date}.',
} as const satisfies IdentityCatalog;

export default ar;
