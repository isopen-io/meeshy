type Preview = { readonly id: string; readonly mimeType: string };

/** L'aperçu local d'une pièce du Kernel se déclare tel, pour que nul cache ne le range en clair (#24421). */
export const MEMORY_ONLY_PREVIEW = { memoryOnly: true } as const;

/**
 * CE QU'UN CACHE RANGÉ SUR L'APPAREIL GARDE D'UNE PIÈCE DU KERNEL — qu'il y en a une, et son genre. Ni nom, ni poids, ni
 * dimensions, ni empreinte visuelle : la ligne de liste et la file d'envoi sont écrites avant même l'envoi.
 */
export const undetailedPreview = ({ id, mimeType }: Preview) => ({
  id, mimeType, messageId: '', fileName: '', originalName: '', fileSize: 0, fileUrl: '', uploadedBy: '', createdAt: '',
  isForwarded: false, isViewOnce: false, viewOnceCount: 0, isBlurred: false, viewedCount: 0, downloadedCount: 0, consumedCount: 0, isEncrypted: false,
});

/** Passe de sérialisation : elle atteint l'aperçu où qu'il soit (ligne de liste, détail, fil), et pour tout compte rangé. */
export const withoutMemoryOnlyDetail = (value: unknown): unknown =>
  typeof value === 'object' && value !== null && (value as { readonly memoryOnly?: unknown }).memoryOnly === true ? undetailedPreview(value as Preview) : value;
