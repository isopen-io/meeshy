import type { KernelDestroyCatalog } from '@/lib/i18n-kernel-destroy';

/**
 * LA PAGE `/kernel/destroy` VENUE DU COURRIEL — ses libellés, importés par la
 * seule page qui les rend : les catalogues d'interface (budget
 * `interface_catalogs`) n'en portent rien. `routes/kernel-destroy.tsx`
 * (#21480, #21532).
 */
const deKernelDestroy = {
  'kernelDestroy.title': 'My Kernel vernichten?',
  'kernelDestroy.body': 'Alles in deinem Tresor — Bilder, Videos, Dokumente, Musik — wird auf all deinen Geräten gelöscht. Das ist endgültig: Niemand, nicht einmal Meeshy, kann etwas wiederherstellen.',
  'kernelDestroy.confirm': 'Meinen Kernel vernichten',
  'kernelDestroy.keep': 'Meinen Kernel behalten',
  'kernelDestroy.done.title': 'My Kernel ist vernichtet',
  'kernelDestroy.done.body': 'Dein Tresor und sein Inhalt sind gelöscht. Du kannst in der App einen neuen anlegen.',
  'kernelDestroy.home': 'Zur Startseite',
  'kernelDestroy.failed.title': 'Kernel nicht vernichtet',
  'kernelDestroy.missing': 'Dieser Link enthält keinen Code. Öffne den Link aus der neuesten E-Mail.',
  'kernelDestroy.invalid': 'Dieser Link ist abgelaufen, wurde schon verwendet oder gehört nicht zu diesem Konto.',
  'kernelDestroy.gone': 'Dein Kernel existiert bereits nicht mehr.',
} as const satisfies KernelDestroyCatalog;

export default deKernelDestroy;
