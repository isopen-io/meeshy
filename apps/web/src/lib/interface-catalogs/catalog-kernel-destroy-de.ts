import type { KernelDestroyCatalog } from '@/lib/i18n-kernel-destroy-catalog';

/** Le lien « tout supprimer » de My Kernel — voir `catalog-kernel-destroy-fr.ts`. */
const de = {
  'kernelDestroy.ask.title': 'Alles in My Kernel löschen?',
  'kernelDestroy.ask.body': 'Der Tresor und sein gesamter Inhalt werden endgültig gelöscht. Niemand, auch nicht Meeshy, kann ihn wiederherstellen.',
  'kernelDestroy.ask.confirm': 'Alles löschen',
  'kernelDestroy.ask.working': 'Wird gelöscht…',
  'kernelDestroy.done.title': 'My Kernel ist gelöscht',
  'kernelDestroy.done.body': 'Der Tresor und sein Inhalt sind gelöscht. In den Einstellungen kannst du einen neuen anlegen.',
  'kernelDestroy.failed.title': 'Tresor nicht gelöscht',
  'kernelDestroy.missing': 'Dieser Link enthält keinen Code. Öffne den aus der neuesten E-Mail.',
  'kernelDestroy.invalid': 'Dieser Link passt zu keinem Tresor dieses Kontos oder wurde bereits verwendet.',
} as const satisfies KernelDestroyCatalog;

export default de;
