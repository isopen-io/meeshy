import type { KernelDestroyCatalog } from '@/lib/i18n-kernel-destroy-catalog';

/** Le lien « tout supprimer » de My Kernel — voir `catalog-kernel-destroy-fr.ts`. */
const ar = {
  'kernelDestroy.ask.title': 'حذف كل شيء في My Kernel؟',
  'kernelDestroy.ask.body': 'ستُمحى الخزنة وكل ما فيها نهائيًا. لن يتمكن أحد، ولا حتى Meeshy، من استعادتها.',
  'kernelDestroy.ask.confirm': 'حذف كل شيء',
  'kernelDestroy.ask.working': 'جارٍ الحذف…',
  'kernelDestroy.done.title': 'تم حذف My Kernel',
  'kernelDestroy.done.body': 'تم محو الخزنة ومحتواها. يمكنك إنشاء خزنة جديدة من الإعدادات.',
  'kernelDestroy.failed.title': 'لم تُحذف الخزنة',
  'kernelDestroy.missing': 'هذا الرابط لا يحمل أي رمز. افتح الرابط في أحدث بريد إلكتروني.',
  'kernelDestroy.invalid': 'هذا الرابط لا يطابق أي خزنة في هذا الحساب، أو سبق استخدامه.',
} as const satisfies KernelDestroyCatalog;

export default ar;
