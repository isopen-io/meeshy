import { safeLocalStorage, type SafeStorage } from '@/lib/storage';

/**
 * « IMAGER RAPIDE » N'EXISTE QU'AVEC UN FORMAT PAR DÉFAUT (#21836, #25596) —
 * miroir de `MessageCardExportMenu.hasDefaultFormat` : sans lui, l'appui long
 * ouvre l'atelier comme le toucher, où ce format se choisit. Le format se lit
 * AU GESTE, jamais au rendu de la surface, et son module ne se charge qu'alors.
 * Écrit une fois pour la publication et le commentaire.
 */
export function quickExportOffered(storage: () => Pick<SafeStorage, 'getItem'> = safeLocalStorage): Promise<boolean> {
  return import('./message-card-format').then(({ readDefaultMessageCardFormat }) => readDefaultMessageCardFormat(storage()) !== null);
}

export function withQuickExport<T extends object>(request: T, storage: () => Pick<SafeStorage, 'getItem'> = safeLocalStorage): Promise<T | (T & { readonly quick: true })> {
  return quickExportOffered(storage).then((offered) => (offered ? { ...request, quick: true as const } : request));
}
