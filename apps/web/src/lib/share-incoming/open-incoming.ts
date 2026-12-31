import { currentInterfaceLanguage } from '@/lib/interface-language';
import type { SendPayload } from '@/lib/send/send-sheet-plan';
import { openSendSheet, type SheetKeep, type SendSheetRequest } from '@/lib/send/send-sheet-store';
import { showFeedbackPill } from '@/lib/view/feedback-pill';

const filled = (parts: readonly (string | undefined)[]): string => parts.filter((part) => part !== undefined && part !== '').join('\n');

/** Le texte qui part au Kernel : celui de l'autre app. Une légende écrite ici n'en est pas. */
const sharedTextOf = ({ payload, caption }: SendSheetRequest): string => (payload.kind === 'text' ? filled([payload.text, payload.url]) : (caption ?? ''));

/** « Ajouter au Kernel » sur ce partage ; `undefined` : cette passerelle n'en sert pas. */
async function keepOf(request: SendSheetRequest): Promise<SheetKeep | undefined> {
  const language = currentInterfaceLanguage();
  const [{ kernelOffer }, { loadMessagePiecesCatalog, translateMessagePieces }] = await Promise.all([import('@/lib/kernel/kernel-offer'), import('@/lib/i18n-message-pieces-catalog')]);
  await Promise.all([kernelOffer.prepare(), loadMessagePiecesCatalog(language)]);
  if (!kernelOffer.isOffered()) return undefined;
  const text = sharedTextOf(request);
  const announce = (message: string): void => showFeedbackPill({ id: 'kernel-keep:offline', kind: 'error', message });
  return {
    label: translateMessagePieces(language, 'message.menu.keep'),
    run: (leaving: SendPayload) => kernelOffer.keep({ files: leaving.kind === 'files' ? leaving.files : [], ...(text === '' ? {} : { text }) }, announce),
  };
}

/** La feuille « Envoyer » sur ce qu'une autre app a partagé. Elle s'ouvre aussitôt ; le Kernel s'y ajoute quand on le sait servi (#26192). */
export const openIncomingShare = (request: SendSheetRequest): void => openSendSheet({ ...request, askKeep: () => keepOf(request) });

/** Un partage que Meeshy n'a pas pu recevoir (#26812) : la feuille n'a rien à ouvrir, la pilule le dit. */
export async function sayShareNotReceived(): Promise<void> {
  const language = currentInterfaceLanguage();
  const { loadSendSheetCatalog, translateSendSheet } = await import('@/lib/i18n-send-sheet-catalog');
  await loadSendSheetCatalog(language);
  showFeedbackPill({ id: `share-not-received:${crypto.randomUUID()}`, kind: 'error', message: translateSendSheet(language, 'sendSheet.receiveFailed') });
}
