import { createStore, type StoreApi } from 'zustand/vanilla';

/**
 * LA PROGRESSION D'UN TÉLÉCHARGEMENT, PAR PIÈCE (#25141) — jumelle, côté
 * réception, de `send/send-progress.ts` : « enregistrer » un média ou un fichier
 * montre sa progression SUR le contenu (la même vue que l'envoi), sous
 * l'identifiant de la pièce. `fraction: null` = flux sans longueur (indéterminé).
 * Chaque entrée porte l'annulation de SA pièce ; la tuile en lit une clé, bornée
 * à 1 % : un point gagné ne redessine que cette tuile.
 */
export type DownloadEntry = {
  readonly fraction: number | null;
  readonly total: number;
  readonly cancel: () => void;
};

export type DownloadProgressState = {
  readonly entries: Readonly<Record<string, DownloadEntry>>;
  begin(attachmentId: string, params: { readonly total: number; readonly cancel: () => void }): void;
  report(attachmentId: string, fraction: number | null): void;
  end(attachmentId: string): void;
  cancel(attachmentId: string): void;
};

const percentOf = (fraction: number): number => Math.round(fraction * 100);
const clamped = (fraction: number): number => Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));

export function createDownloadProgressStore(): StoreApi<DownloadProgressState> {
  return createStore<DownloadProgressState>((set, get) => ({
    entries: {},
    begin: (attachmentId, { total, cancel }) => set((state) => ({ entries: { ...state.entries, [attachmentId]: { fraction: 0, total, cancel } } })),
    report: (attachmentId, fraction) => {
      const known = get().entries[attachmentId];
      if (known === undefined) return;
      const next = fraction === null ? null : clamped(fraction);
      if (known.fraction === next || (known.fraction !== null && next !== null && percentOf(known.fraction) === percentOf(next))) return;
      set((state) => ({ entries: { ...state.entries, [attachmentId]: { ...known, fraction: next } } }));
    },
    end: (attachmentId) => {
      if (get().entries[attachmentId] === undefined) return;
      set((state) => {
        const { [attachmentId]: _gone, ...rest } = state.entries;
        return { entries: rest };
      });
    },
    cancel: (attachmentId) => get().entries[attachmentId]?.cancel(),
  }));
}

export const downloadProgressStore = createDownloadProgressStore();
