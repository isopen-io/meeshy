/**
 * LES PIÈCES DÉJÀ MONTÉES D'UN ENVOI INTERROMPU (#25141) — annuler ou perdre le
 * réseau au milieu d'un lot ne doit pas refaire les fichiers que la passerelle a
 * déjà reçus : l'identifiant serveur de chaque pièce terminée se retient sous le
 * `localId` de sa tuile, et le réessai ne remonte que le reste. La mémoire est
 * celle de la session, bornée dans le temps : passé `ttlMs`, la passerelle a pu
 * balayer la pièce orpheline (#19865), et mieux vaut la remonter que de réclamer
 * un identifiant mort. Un envoi dont TOUTES les pièces sont montées les confie à
 * l'outbox (`markUploaded`) et les oublie ici.
 */
export type MountedPieces = {
  remember(localId: string, attachmentId: string): void;
  recall(localId: string): string | undefined;
  forget(localIds: readonly string[]): void;
};

export const MOUNTED_PIECE_TTL_MS = 10 * 60_000;

export function createMountedPieces(params: { readonly now?: () => number; readonly ttlMs?: number } = {}): MountedPieces {
  const now = params.now ?? Date.now;
  const ttlMs = params.ttlMs ?? MOUNTED_PIECE_TTL_MS;
  const known = new Map<string, { readonly attachmentId: string; readonly at: number }>();
  return {
    remember: (localId, attachmentId) => void known.set(localId, { attachmentId, at: now() }),
    recall: (localId) => {
      const entry = known.get(localId);
      if (entry === undefined) return undefined;
      if (now() - entry.at > ttlMs) {
        known.delete(localId);
        return undefined;
      }
      return entry.attachmentId;
    },
    forget: (localIds) => localIds.forEach((localId) => known.delete(localId)),
  };
}

export const mountedPieces: MountedPieces = createMountedPieces();
