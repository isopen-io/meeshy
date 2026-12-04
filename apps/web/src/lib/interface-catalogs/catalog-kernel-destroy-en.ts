import type { KernelDestroyCatalog } from '@/lib/i18n-kernel-destroy-catalog';

/** Le lien « tout supprimer » de My Kernel — voir `catalog-kernel-destroy-fr.ts`. */
const en = {
  'kernelDestroy.ask.title': 'Delete everything in My Kernel?',
  'kernelDestroy.ask.body': 'The vault and everything in it will be erased for good. Nobody, not even Meeshy, will be able to recover it.',
  'kernelDestroy.ask.confirm': 'Delete everything',
  'kernelDestroy.ask.working': 'Deleting…',
  'kernelDestroy.done.title': 'My Kernel is deleted',
  'kernelDestroy.done.body': 'The vault and its contents are erased. You can create a new one from Settings.',
  'kernelDestroy.failed.title': 'Vault not deleted',
  'kernelDestroy.missing': 'This link carries no code. Open the one in the most recent email.',
  'kernelDestroy.invalid': 'This link matches no vault on this account, or it has already been used.',
} as const satisfies KernelDestroyCatalog;

export default en;
