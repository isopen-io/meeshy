import type { Attachment } from '@/lib/api/types';
import type { FileDeliveryHost } from '@/lib/media/file-delivery-host';
import type { NoticeKey, SavableMedia } from '@/lib/media/save-piece';
import { servedMediaFile } from '@/lib/media/served-media';
import { mediaLeaves } from '@/lib/view/content-exit';
import { soleSaveablePieceOf } from '@/lib/view/message-piece';

import type { SendSheetSource } from './send-sheet-store';

/**
 * CE QUI PART D'UN MESSAGE HORS DE MEESHY, DEPUIS LA FEUILLE « ENVOYER » (#25205, #25346) — miroir de
 * `MessageExitTransport.shareOutPayload` (iOS). « Partager » remet au système le texte que la bulle AFFICHE,
 * ou le fichier de la pièce choisie — sinon de la première qui sort, avec ce texte en légende. Une pièce
 * choisie part sans le texte du message. Ce qui ne sort pas n'arrive jamais ici : `planShare` le retient.
 */
export type ShareOutOutcome = 'shared' | 'cancelled' | 'again' | 'offline' | 'failed';

export type SourceExits = {
  /** `null` : ce navigateur ne sait pas partager ce contenu (loi 4). */
  readonly shareOut: (() => Promise<ShareOutOutcome>) | null;
  readonly save: (() => Promise<NoticeKey>) | null;
};

export type SourceDoors = {
  readonly share: ((data: { readonly text: string }) => Promise<void>) | undefined;
  readonly files: Pick<FileDeliveryHost, 'canShareFiles' | 'shareFiles'>;
};

const PLACE = 'application/x-location';

const outcomeOf = (error: unknown): ShareOutOutcome => {
  const name = error instanceof Error ? error.name : '';
  if (name === 'AbortError') return 'cancelled';
  return name === 'NotAllowedError' ? 'again' : 'failed';
};

const handed = (sharing: Promise<void>): Promise<ShareOutOutcome> => sharing.then(() => 'shared', outcomeOf);

/** Le fichier se récupère au geste. Si le système veut alors un nouveau toucher, il est prêt : le second part aussitôt. */
function fileShareOut(piece: SavableMedia, text: string | undefined, { canShareFiles, shareFiles }: SourceDoors['files']): SourceExits['shareOut'] {
  if (canShareFiles?.({ files: [new File([], piece.originalName, { type: piece.mimeType })] }) !== true || shareFiles === undefined) return null;
  let ready: File | null = null;
  return async () => {
    if (ready === null) {
      const { fetchPiece } = await import('@/lib/media/save-piece');
      const fetched = await fetchPiece(piece);
      if (fetched.status === 'failed') {
        if (fetched.notice === 'media.viewer.save_cancelled') return 'cancelled';
        return fetched.notice === 'media.viewer.offline' ? 'offline' : 'failed';
      }
      ready = servedMediaFile(fetched.blob, fetched.fileName, { type: fetched.blob.type === '' ? piece.mimeType : fetched.blob.type });
    }
    return handed(shareFiles({ files: [ready], ...(text === undefined ? {} : { text }) }));
  };
}

const firstLeaving = (message: NonNullable<SendSheetSource['message']>, now: number): Attachment | undefined =>
  (message.attachments ?? []).find((piece) => piece.mimeType !== PLACE && piece.fileUrl !== '' && mediaLeaves({ message, piece, now }));

export function sourceExits({ message, piece, text }: SendSheetSource, doors: SourceDoors, now: number = Date.now()): SourceExits {
  const shown = text === undefined || text.trim() === '' ? undefined : text;
  const outgoing = piece ?? (message === undefined ? undefined : firstLeaving(message, now));
  const saved = piece ?? (message === undefined ? null : soleSaveablePieceOf(message, now));
  const { share } = doors;
  const textOut = shown === undefined || share === undefined ? null : () => handed(share({ text: shown }));
  return {
    shareOut: outgoing === undefined ? textOut : fileShareOut(outgoing, shown, doors.files),
    save: saved === null ? null : () => import('@/lib/media/save-piece').then(({ savePiece }) => savePiece(saved)),
  };
}
