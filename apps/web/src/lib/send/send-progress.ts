import { createStore, type StoreApi } from 'zustand/vanilla';

import type { PendingUpload } from '@/lib/api/attachments';

/**
 * LA PROGRESSION D'ENVOI PAR MESSAGE (#16134, jumelle web de #14702) — la
 * fraction de téléversement de CHAQUE bulle optimiste, indexée par son
 * `clientMessageId`. Hors de l'outbox : l'outbox porte l'état d'un envoi, pas
 * un compteur qui bouge à chaque tranche TUS. Seule la pastille de la bulle
 * concernée s'abonne (`Check`), bornée à 1 % : un point gagné ne redessine
 * que SA pastille, jamais le fil.
 */
export type PieceProgress = {
  readonly clientMessageId: string;
  readonly sent: number;
  readonly total: number;
  /** La pièce se compresse : rien n'est parti, et sa fraction n'est pas connue (#26812). */
  readonly isPreparing?: true;
};

export type SendProgressState = {
  readonly fractions: Readonly<Record<string, number>>;
  /**
   * LES OCTETS PAR PIÈCE (#25141), sous le `localId` de la pièce — l'identifiant
   * de la tuile du fil (`pendingAttachmentOf`) : chaque tuile lit SA clé et ne se
   * redessine qu'au pourcent gagné par SA pièce.
   */
  readonly pieces: Readonly<Record<string, PieceProgress>>;
  report(clientMessageId: string, fraction: number): void;
  preparePiece(clientMessageId: string, localId: string, total: number): void;
  reportPiece(clientMessageId: string, localId: string, sent: number, total: number): void;
  clear(clientMessageId: string): void;
};

const percentOf = (fraction: number): number => Math.round(fraction * 100);
const clamped = (fraction: number): number => Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));

export function createSendProgressStore(): StoreApi<SendProgressState> {
  return createStore<SendProgressState>((set, get) => ({
    fractions: {},
    pieces: {},
    preparePiece: (clientMessageId, localId, total) => {
      if (!Number.isFinite(total) || total <= 0) return;
      set((state) => ({ pieces: { ...state.pieces, [localId]: { clientMessageId, sent: 0, total, isPreparing: true } } }));
    },
    reportPiece: (clientMessageId, localId, sent, total) => {
      if (!Number.isFinite(total) || total <= 0) return;
      const next = Math.min(total, Math.max(0, Number.isFinite(sent) ? sent : 0));
      const known = get().pieces[localId];
      if (known !== undefined && known.isPreparing !== true && percentOf(known.sent / known.total) === percentOf(next / total)) return;
      set((state) => ({ pieces: { ...state.pieces, [localId]: { clientMessageId, sent: next, total } } }));
    },
    report: (clientMessageId, fraction) => {
      const next = clamped(fraction);
      const known = get().fractions[clientMessageId];
      if (known !== undefined && percentOf(known) === percentOf(next)) return;
      set((state) => ({ fractions: { ...state.fractions, [clientMessageId]: next } }));
    },
    clear: (clientMessageId) => {
      const ownsPiece = Object.values(get().pieces).some((piece) => piece.clientMessageId === clientMessageId);
      if (get().fractions[clientMessageId] === undefined && !ownsPiece) return;
      set((state) => {
        const { [clientMessageId]: _gone, ...rest } = state.fractions;
        const pieces = Object.fromEntries(Object.entries(state.pieces).filter(([, piece]) => piece.clientMessageId !== clientMessageId));
        return { fractions: rest, pieces };
      });
    },
  }));
}

export const sendProgressStore = createSendProgressStore();

/**
 * AVANT LE PREMIER OCTET (#26812) — chaque pièce porte son cercle dès l'envoi, sans fraction tant qu'elle se
 * compresse, puis à zéro quand elle n'attend plus que son tour. Rend ce que la préparation appelle à chaque pièce
 * prête ; une pièce dont l'envoi s'est arrêté entre-temps ne revient pas.
 */
export function trackPreparation(
  store: StoreApi<SendProgressState> | undefined,
  clientMessageId: string,
  pieces: readonly PendingUpload[],
): (prepared: PendingUpload) => void {
  pieces.forEach(({ localId, file }) => {
    if (localId !== undefined) store?.getState().preparePiece(clientMessageId, localId, file.size);
  });
  return ({ localId, file }) => {
    if (store === undefined || localId === undefined || store.getState().pieces[localId]?.isPreparing !== true) return;
    store.getState().reportPiece(clientMessageId, localId, 0, file.size);
  };
}

/** La fraction d'un message : chaque fichier pèse son nombre d'octets. */
export function transferFraction(sizes: readonly number[], fractions: readonly number[]): number {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total <= 0) return 0;
  return sizes.reduce((sum, size, index) => sum + size * clamped(fractions[index] ?? 0), 0) / total;
}
