import type { PendingProvenance } from '@/lib/send/attachments';
import { pastedContentOf, routePastedContent, textOriginAfterPaste, type TextOrigin } from '@/lib/send/paste-route';
import type { CatalogueFileDeps } from '@/lib/stickers/catalogue-file';
import { copiedStickerPick, type CopiedStickerPick } from '@/lib/stickers/copied-sticker';

/**
 * **CE QU'ON COLLE DANS LE CHAMP D'UN MESSAGE** (#9037, #22968) — trois issues,
 * dans cet ordre :
 *
 * 1. un lien `meeshy-sticker:` SEUL part comme le sticker qu'il désigne, avec
 *    son gabarit donc son sens (`copiedStickerPick`) ; si son image ne se
 *    refait pas, le lien entre comme du texte, rien n'est perdu ;
 * 2. un fichier devient une pièce, un texte qui dépasserait la limite du
 *    serveur part en `.txt` (`routePastedContent`) ;
 * 3. le reste est laissé au navigateur.
 */
export type ComposerPasteDeps = {
  readonly maxLength: number | undefined;
  readonly textOrigin: { current: TextOrigin | undefined };
  readonly addFiles: (files: readonly File[], origin: PendingProvenance['origin']) => void;
  readonly onSticker: (picked: CopiedStickerPick) => void;
  readonly insertText: (text: string) => void;
  readonly fileDeps?: CatalogueFileDeps | undefined;
  /** La langue de l'expéditeur, celle de l'image de repli d'un sticker écrit (#22995). */
  readonly language?: string | undefined;
};

type PasteEvent = {
  readonly currentTarget: HTMLTextAreaElement;
  readonly clipboardData: DataTransfer | null;
  preventDefault(): void;
};

export function handleComposerPaste(event: PasteEvent, deps: ComposerPasteDeps): void {
  if (event.clipboardData === null) return;
  const el = event.currentTarget;
  const pasted = pastedContentOf(event.clipboardData);
  const copied = pasted.files.length === 0 ? copiedStickerPick(pasted.text, { fileDeps: deps.fileDeps, alone: true, language: deps.language }) : null;
  if (copied !== null) {
    event.preventDefault();
    void copied.then((picked) => (picked === null ? deps.insertText(pasted.text) : deps.onSticker(picked)));
    return;
  }
  const decision = routePastedContent({
    pasted,
    current: el.value,
    selection: { start: el.selectionStart, end: el.selectionEnd },
    now: new Date(),
    ...(deps.maxLength === undefined ? {} : { maxLength: deps.maxLength }),
  });
  deps.textOrigin.current = textOriginAfterPaste(deps.textOrigin.current, decision, pasted.text);
  if (decision.kind === 'native') return;
  event.preventDefault();
  deps.addFiles(decision.files, 'pasted');
}
