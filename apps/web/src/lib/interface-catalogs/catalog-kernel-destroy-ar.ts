import type { KernelDestroyCatalog } from '@/lib/i18n-kernel-destroy';

/**
 * LA PAGE `/kernel/destroy` VENUE DU COURRIEL — ses libellés, importés par la
 * seule page qui les rend : les catalogues d'interface (budget
 * `interface_catalogs`) n'en portent rien. `routes/kernel-destroy.tsx`
 * (#21480, #21532).
 */
const arKernelDestroy = {
  'kernelDestroy.title': 'هل تريد تدمير My Kernel؟',
  'kernelDestroy.body': 'ستُمحى كل النسخ المحفوظة في خزنتك — الصور والفيديوهات والمستندات والموسيقى والرسائل — من جميع أجهزتك. هذا نهائي. لن تُمَسّ النسخ الأصلية. وإذا كنت قد حذفت إحداها، فستُفقد نسختها أيضًا.',
  'kernelDestroy.confirm': 'تدمير My Kernel',
  'kernelDestroy.keep': 'الاحتفاظ بـ My Kernel',
  'kernelDestroy.password': 'كلمة مرور الحساب',
  'kernelDestroy.wrongPassword': 'كلمة المرور غير صحيحة. لم يُمحَ أي شيء.',
  'kernelDestroy.noPassword.title': 'أنشئ كلمة مرور أولًا',
  'kernelDestroy.noPassword.body': 'يتطلب محو Kernel كلمة مرور حسابك، وليست لديك كلمة مرور بعد.',
  'kernelDestroy.noPassword.action': 'استلام الرابط عبر البريد الإلكتروني',
  'kernelDestroy.noPassword.sent': 'أنشئ كلمة مرورك بالرابط الذي ستتلقاه، ثم افتح رسالة التنبيه من جديد.',
  'kernelDestroy.done.title': 'تم تدمير My Kernel',
  'kernelDestroy.done.body': 'تم محو خزنتك ومحتواها. يمكنك إنشاء خزنة جديدة من التطبيق.',
  'kernelDestroy.home': 'العودة إلى الصفحة الرئيسية',
  'kernelDestroy.failed.title': 'لم يتم تدمير Kernel',
  'kernelDestroy.missing': 'لا يحمل هذا الرابط أي رمز. افتح الرابط الموجود في أحدث رسالة بريد إلكتروني.',
  'kernelDestroy.invalid': 'انتهت صلاحية هذا الرابط أو سبق استخدامه أو لا يخص هذا الحساب.',
  'kernelDestroy.gone': 'لم يعد Kernel الخاص بك موجودًا.',
} as const satisfies KernelDestroyCatalog;

export default arKernelDestroy;
