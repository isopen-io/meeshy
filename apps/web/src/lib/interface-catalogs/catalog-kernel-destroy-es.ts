import type { KernelDestroyCatalog } from '@/lib/i18n-kernel-destroy';

/**
 * LA PAGE `/kernel/destroy` VENUE DU COURRIEL — ses libellés, importés par la
 * seule page qui les rend : les catalogues d'interface (budget
 * `interface_catalogs`) n'en portent rien. `routes/kernel-destroy.tsx`
 * (#21480, #21532).
 */
const esKernelDestroy = {
  'kernelDestroy.title': '¿Destruir My Kernel?',
  'kernelDestroy.body': 'Todas las copias guardadas en tu cofre — imágenes, vídeos, documentos, música, mensajes — se borrarán en todos tus dispositivos. Es definitivo. Los originales no se tocan. Si eliminaste alguno, su copia también se pierde.',
  'kernelDestroy.confirm': 'Destruir mi Kernel',
  'kernelDestroy.keep': 'Conservar mi Kernel',
  'kernelDestroy.password': 'Contraseña de la cuenta',
  'kernelDestroy.wrongPassword': 'Contraseña incorrecta. No se ha borrado nada.',
  'kernelDestroy.noPassword.title': 'Primero crea una contraseña',
  'kernelDestroy.noPassword.body': 'Para borrar tu Kernel hace falta la contraseña de tu cuenta, y aún no tienes ninguna.',
  'kernelDestroy.noPassword.action': 'Recibir el enlace por correo',
  'kernelDestroy.noPassword.sent': 'Crea tu contraseña con el enlace que recibas y vuelve a abrir el correo de alerta.',
  'kernelDestroy.done.title': 'My Kernel ha sido destruido',
  'kernelDestroy.done.body': 'Tu cofre y su contenido se han borrado. Podrás crear uno nuevo desde la app.',
  'kernelDestroy.home': 'Volver al inicio',
  'kernelDestroy.failed.title': 'Kernel no destruido',
  'kernelDestroy.missing': 'Este enlace no incluye ningún código. Abre el del correo más reciente.',
  'kernelDestroy.invalid': 'Este enlace ha caducado, ya se usó o no corresponde a esta cuenta.',
  'kernelDestroy.gone': 'Tu Kernel ya no existe.',
} as const satisfies KernelDestroyCatalog;

export default esKernelDestroy;
