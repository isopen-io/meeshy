import type { ShareDestination } from '@/lib/api/social-events-v2-types';
import { createStore, type StoreApi } from 'zustand/vanilla';

import type { Message } from '@/lib/api/types';
import type { NoticeKey, SavableMedia } from '@/lib/media/save-piece';

import type { ShownPayload } from './arriving-file';
import type { QueuedSend } from './send-queue';
import type { SendPayload } from './send-sheet-plan';

/**
 * L'OUVERTURE DE LA FEUILLE D'ENVOI (#8884) — le magasin que TOUTE entrée
 * actionne : le menu d'un message (transfert), une visionneuse plein écran, le
 * partage d'une publication, l'image venue de l'extérieur. Un seul geste
 * (`openSendSheet`), un seul hôte monté à la racine qui s'y abonne — l'entrée
 * ne monte jamais sa propre feuille.
 *
 * Sans dépendance à la vue (motif `conversation-store.ts`, `zustand/vanilla`) :
 * mémoire seule, rien de persisté. `intent` ne change PAS ce qui part (le plan
 * dépend du contenu et des cibles) mais le mot du BOUTON qui l'ouvre —
 * « Transférer » depuis une conversation, « Envoyer » ailleurs. La feuille, elle,
 * dit toujours « Envoyer », comme sur iPhone (#25346).
 */
export type SendSheetIntent = 'forward' | 'share';

/** Le message ou sa pièce : la feuille en tire « Partager » hors de Meeshy et « Enregistrer » (`source-exits.ts`). */
export type SendSheetSource = {
  readonly message?: Message;
  /** La pièce choisie : elle seule sort, sans le texte du message. */
  readonly piece?: SavableMedia;
  /** Le texte que la bulle AFFICHE, dans la langue choisie par le lecteur. */
  readonly text?: string | undefined;
};

/** Ses mots, et le geste ; `leaving` : ce que la feuille tient encore, pièces retirées comprises. */
export type SheetKeep = { readonly label: string; readonly run: (leaving: SendPayload) => void };

export type SendSheetRequest = {
  readonly payload: ShownPayload;
  readonly intent: SendSheetIntent;
  /** L'envoi déjà lancé que la feuille rouvre (#26814) : elle montre où il en est, sans rien redemander. */
  readonly following?: QueuedSend;
  /** Les fichiers partagés qu'on n'a pas reçus, par leur nom (#26812). */
  readonly lost?: readonly string[];
  /** La légende déjà écrite — le texte qu'une autre app a joint à ses fichiers (D9). */
  readonly caption?: string;
  /** « Plus d’options… » : la feuille système, avec l’adresse à partager. */
  readonly moreOptions?: { readonly url?: string };
  /**
   * Appelé UNE fois quand le partage est réellement parti — un envoi abouti à
   * une conversation ou une publication, ou « Plus d’options… » / « Copier le
   * lien » : l'entrée y accroche son compteur (`POST /posts/:id/share`).
   * Jamais à l'ouverture, jamais sur un envoi refusé.
   */
  /** #10502 — par où le partage est parti (conversation, publication, lien copié, feuille du système). */
  readonly onShared?: (destination?: ShareDestination) => void;
  /**
   * « Enregistrer » (#21307) — l'entrée qui SAIT enregistrer le média (la
   * vidéo, l'audio, l'image) le dit ici ; la feuille pose le bouton à côté de
   * « Partager » et de la copie, sauf quand la loi du partage retient
   * l'enregistrement (flamme, flou, vue unique). Rend l'avis à annoncer.
   */
  readonly save?: () => Promise<NoticeKey>;
  /**
   * « Partager » hors Meeshy, quand l'entrée sait mieux faire qu'une adresse
   * (#21307) : MA story remet son FICHIER composé (#13881). La feuille appelle
   * ce geste à la place de la feuille du système sur le lien, puis se ferme.
   */
  readonly shareOut?: () => void;
  /** Ce qui part d'un message (#25346). Absent d'une sélection : la feuille partage alors son propre texte. */
  readonly source?: SendSheetSource;
  /** « Ajouter au Kernel » (#26192), posé par l'entrée qui l'offre déjà à son menu : même offre, même geste. */
  readonly keep?: SheetKeep | undefined;
  /** L'entrée ne sait pas encore si le Kernel est servi : le bouton paraît à sa réponse. */
  readonly askKeep?: () => Promise<SheetKeep | undefined>;
};

export type SendSheetState = {
  readonly request: SendSheetRequest | null;
  open(request: SendSheetRequest): void;
  close(): void;
};

export function createSendSheetStore(): StoreApi<SendSheetState> {
  return createStore<SendSheetState>((set, get) => ({
    request: null,
    open: (request) => set({ request }),
    close: () => {
      if (get().request !== null) set({ request: null });
    },
  }));
}

export const sendSheetStore = createSendSheetStore();

export const openSendSheet = (request: SendSheetRequest): void => sendSheetStore.getState().open(request);

export const closeSendSheet = (): void => sendSheetStore.getState().close();
