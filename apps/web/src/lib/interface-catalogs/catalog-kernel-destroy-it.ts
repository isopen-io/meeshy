import type { KernelDestroyCatalog } from '@/lib/i18n-kernel-destroy';

/**
 * LA PAGE `/kernel/destroy` VENUE DU COURRIEL — ses libellés, importés par la
 * seule page qui les rend : les catalogues d'interface (budget
 * `interface_catalogs`) n'en portent rien. `routes/kernel-destroy.tsx`
 * (#21480, #21532).
 */
const itKernelDestroy = {
  'kernelDestroy.title': 'Distruggere My Kernel?',
  'kernelDestroy.body': 'Tutto ciò che contiene la tua cassaforte — immagini, video, documenti, musica — verrà cancellato su tutti i tuoi dispositivi. È irreversibile: nessuno, nemmeno Meeshy, potrà recuperare nulla.',
  'kernelDestroy.confirm': 'Distruggi il mio Kernel',
  'kernelDestroy.keep': 'Tieni il mio Kernel',
  'kernelDestroy.done.title': 'My Kernel è stato distrutto',
  'kernelDestroy.done.body': 'La tua cassaforte e il suo contenuto sono stati cancellati. Potrai crearne una nuova dall’app.',
  'kernelDestroy.home': 'Torna alla home',
  'kernelDestroy.failed.title': 'Kernel non distrutto',
  'kernelDestroy.missing': 'Questo link non contiene alcun codice. Apri quello dell’e-mail più recente.',
  'kernelDestroy.invalid': 'Questo link è scaduto, è già stato usato o non corrisponde a questo account.',
  'kernelDestroy.gone': 'Il tuo Kernel non esiste più.',
} as const satisfies KernelDestroyCatalog;

export default itKernelDestroy;
