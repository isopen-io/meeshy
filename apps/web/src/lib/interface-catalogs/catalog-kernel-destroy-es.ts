import type { KernelDestroyCatalog } from '@/lib/i18n-kernel-destroy-catalog';

/** Le lien « tout supprimer » de My Kernel — voir `catalog-kernel-destroy-fr.ts`. */
const es = {
  'kernelDestroy.ask.title': '¿Borrar todo en My Kernel?',
  'kernelDestroy.ask.body': 'La caja fuerte y todo su contenido se borrarán para siempre. Nadie, ni siquiera Meeshy, podrá recuperarlos.',
  'kernelDestroy.ask.confirm': 'Borrar todo',
  'kernelDestroy.ask.working': 'Borrando…',
  'kernelDestroy.done.title': 'My Kernel se ha borrado',
  'kernelDestroy.done.body': 'La caja fuerte y su contenido se han borrado. Puedes crear una nueva desde Ajustes.',
  'kernelDestroy.failed.title': 'Caja fuerte no borrada',
  'kernelDestroy.missing': 'Este enlace no lleva ningún código. Abre el del correo más reciente.',
  'kernelDestroy.invalid': 'Este enlace no corresponde a ninguna caja fuerte de esta cuenta, o ya se ha usado.',
} as const satisfies KernelDestroyCatalog;

export default es;
