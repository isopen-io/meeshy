import type { KernelDestroyCatalog } from '@/lib/i18n-kernel-destroy-catalog';

/** Le lien « tout supprimer » de My Kernel — voir `catalog-kernel-destroy-fr.ts`. */
const pt = {
  'kernelDestroy.ask.title': 'Apagar tudo no My Kernel?',
  'kernelDestroy.ask.body': 'O cofre e todo o seu conteúdo serão apagados para sempre. Ninguém, nem mesmo a Meeshy, poderá recuperá-los.',
  'kernelDestroy.ask.confirm': 'Apagar tudo',
  'kernelDestroy.ask.working': 'Apagando…',
  'kernelDestroy.done.title': 'O My Kernel foi apagado',
  'kernelDestroy.done.body': 'O cofre e o seu conteúdo foram apagados. Você pode criar um novo nos Ajustes.',
  'kernelDestroy.failed.title': 'Cofre não apagado',
  'kernelDestroy.missing': 'Este link não traz nenhum código. Abra o do e-mail mais recente.',
  'kernelDestroy.invalid': 'Este link não corresponde a nenhum cofre desta conta, ou já foi usado.',
} as const satisfies KernelDestroyCatalog;

export default pt;
