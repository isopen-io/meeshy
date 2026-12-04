import type { KernelDestroyCatalog } from '@/lib/i18n-kernel-destroy';

/**
 * LA PAGE `/kernel/destroy` VENUE DU COURRIEL — ses libellés, importés par la
 * seule page qui les rend : les catalogues d'interface (budget
 * `interface_catalogs`) n'en portent rien. `routes/kernel-destroy.tsx`
 * (#21480, #21532).
 */
const arKernelDestroy = {
  'kernelDestroy.title': 'هل تريد تدمير My Kernel؟',
  'kernelDestroy.body': 'سيُمحى كل ما في خزنتك — الصور والفيديوهات والمستندات والموسيقى — على جميع أجهزتك. لا يمكن التراجع عن ذلك: لا أحد، ولا حتى Meeshy، يستطيع استعادة أي شيء.',
  'kernelDestroy.confirm': 'تدمير My Kernel',
  'kernelDestroy.keep': 'الاحتفاظ بـ My Kernel',
  'kernelDestroy.done.title': 'تم تدمير My Kernel',
  'kernelDestroy.done.body': 'تم محو خزنتك ومحتواها. يمكنك إنشاء خزنة جديدة من التطبيق.',
  'kernelDestroy.home': 'العودة إلى الصفحة الرئيسية',
  'kernelDestroy.failed.title': 'لم يتم تدمير Kernel',
  'kernelDestroy.missing': 'لا يحمل هذا الرابط أي رمز. افتح الرابط الموجود في أحدث رسالة بريد إلكتروني.',
  'kernelDestroy.invalid': 'انتهت صلاحية هذا الرابط أو سبق استخدامه أو لا يخص هذا الحساب.',
  'kernelDestroy.gone': 'لم يعد Kernel الخاص بك موجودًا.',
} as const satisfies KernelDestroyCatalog;

export default arKernelDestroy;
