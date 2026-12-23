import type { KernelDestroyCatalog } from '@/lib/i18n-kernel-destroy';

/**
 * LA PAGE `/kernel/destroy` VENUE DU COURRIEL — ses libellés, importés par la
 * seule page qui les rend : les catalogues d'interface (budget
 * `interface_catalogs`) n'en portent rien. `routes/kernel-destroy.tsx`
 * (#21480, #21532).
 */
const enKernelDestroy = {
  'kernelDestroy.title': 'Destroy My Kernel?',
  'kernelDestroy.body': 'Every copy kept in your vault — images, videos, documents, music, messages — will be erased on all your devices. This can’t be undone. The originals are not affected. If you deleted one, you will lose its copy too.',
  'kernelDestroy.confirm': 'Destroy my Kernel',
  'kernelDestroy.keep': 'Keep my Kernel',
  'kernelDestroy.password': 'Account password',
  'kernelDestroy.wrongPassword': 'Wrong password. Nothing was erased.',
  'kernelDestroy.noPassword.title': 'Create a password first',
  'kernelDestroy.noPassword.body': 'Erasing your Kernel takes your account password, and you don’t have one yet.',
  'kernelDestroy.noPassword.action': 'Email me the link',
  'kernelDestroy.noPassword.sent': 'Create your password with the link you receive, then open the alert email again.',
  'kernelDestroy.done.title': 'My Kernel is destroyed',
  'kernelDestroy.done.body': 'Your vault and its content are erased. You can create a new one from the app.',
  'kernelDestroy.home': 'Back to home',
  'kernelDestroy.failed.title': 'Kernel not destroyed',
  'kernelDestroy.missing': 'This link carries no code. Open the one in the most recent email.',
  'kernelDestroy.invalid': 'This link has expired, was already used, or doesn’t match this account.',
  'kernelDestroy.gone': 'Your Kernel no longer exists.',
} as const satisfies KernelDestroyCatalog;

export default enKernelDestroy;
