import type { KernelDestroyCatalog } from '@/lib/i18n-kernel-destroy-catalog';

/** Le lien « tout supprimer » de My Kernel — voir `catalog-kernel-destroy-fr.ts`. */
const it = {
  'kernelDestroy.ask.title': 'Eliminare tutto in My Kernel?',
  'kernelDestroy.ask.body': 'La cassaforte e tutto il suo contenuto verranno cancellati per sempre. Nessuno, nemmeno Meeshy, potrà recuperarli.',
  'kernelDestroy.ask.confirm': 'Elimina tutto',
  'kernelDestroy.ask.working': 'Eliminazione…',
  'kernelDestroy.done.title': 'My Kernel è stato eliminato',
  'kernelDestroy.done.body': 'La cassaforte e il suo contenuto sono stati cancellati. Puoi crearne una nuova dalle Impostazioni.',
  'kernelDestroy.failed.title': 'Cassaforte non eliminata',
  'kernelDestroy.missing': 'Questo link non contiene alcun codice. Apri quello dell’e-mail più recente.',
  'kernelDestroy.invalid': 'Questo link non corrisponde a nessuna cassaforte di questo account, oppure è già stato usato.',
} as const satisfies KernelDestroyCatalog;

export default it;
