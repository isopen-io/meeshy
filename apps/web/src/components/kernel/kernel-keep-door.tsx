import { createRoot } from 'react-dom/client';

import { currentCredential } from '@/lib/api/client';
import { kernelTextOf, loadKernelCatalog, type KernelText } from '@/lib/i18n-kernel';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { deviceFile } from '@/lib/kernel/device-file';
import { kernelDepositorOf, kernelSession } from '@/lib/kernel/kernel';
import { kernelCategoryOf, kernelLink, type KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelKeepEnd, KernelKeepItem } from '@/lib/kernel/kernel-keep-run';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import type { KernelKeepRequest } from '@/lib/kernel/kernel-offer';
import type { KernelFolder } from '@/lib/kernel/kernel-wire';
import { idleFetch, type IdleFetch } from '@/lib/media/idle-fetch';
import { fetchPiece, type SavableMedia } from '@/lib/media/save-piece';
import { showFeedbackPill, type FeedbackPill } from '@/lib/view/feedback-pill';
import { href, navigate } from '@/routes/route-table';

import { keepWithoutCode } from './kernel-deposit-door';
import { keptText, problemText } from './kernel-parts';
import { KernelKeepSheet, type KernelKeepSheetProps } from './kernel-keep-sheet';
import { useKernelAccount } from './use-kernel-account';

/** Aucun octet reçu pendant ce temps : le téléchargement est figé. Le média se reprend. */
const STALLED_MS = 60_000;

/** D'où vient ce qu'on garde, scellé dans son manifeste : le mot des apps (`KernelKeepSource`). */
const SOURCE = 'conversation';

/** Le média en mémoire seulement, jusqu'à son chiffrement : jamais un fichier, jamais un cache. */
export async function readMedia(media: SavableMedia, signal: AbortSignal, { fetchImpl, isStalled }: IdleFetch = idleFetch(STALLED_MS)): Promise<KernelIncoming | KernelProblem> {
  const fetched = await fetchPiece(media, { signal, cache: 'no-store', deps: { fetchImpl, credential: currentCredential } });
  if (fetched.status === 'failed') return isStalled() || fetched.notice === 'media.viewer.offline' ? 'offline' : 'generic';
  const type = media.mimeType === '' ? fetched.blob.type : media.mimeType;
  return deviceFile(new File([fetched.blob], fetched.fileName, { type }), SOURCE);
}

const AccountKeep = (props: Omit<KernelKeepSheetProps, 'names' | 'sendPasswordLink'>) => {
  const { names, sendPasswordLink } = useKernelAccount();
  return <KernelKeepSheet {...props} names={names} sendPasswordLink={sendPasswordLink} />;
};

/** Ce qu'un lot dit après sa feuille : gardé, ou ce qui manque et qu'un toucher reprend. Aucun nom : le coffre s'est refermé. */
export function keepEndPill(end: KernelKeepEnd, text: KernelText, again: () => void): FeedbackPill {
  const id = `kernel-keep:${crypto.randomUUID()}`;
  const total = end.kept.length + end.rest.length;
  const last = end.kept.at(-1);
  if (end.reason === 'kept' && last !== undefined) return { id, kind: 'success', message: keptText(text, { total, last, already: end.already === true }) };
  const why = end.reason === 'locked' || end.reason === 'kept' ? text.say('kernel.keep.interrupted') : end.reason === 'needs-code' ? null : problemText(text, end.reason);
  const count = end.kept.length === 0 && why === null ? text.count('kernel.web.keep.missing', total) : text.say('kernel.keep.partial', end.kept.length, total);
  const message = [why, count].filter((part) => part !== null).join(' ');
  return { id, kind: 'warning', message, action: { label: text.say('kernel.retry'), run: again } };
}

/** Une fin arrivée onglet masqué attend qu'on puisse la lire. */
const whenSeen = (say: () => void): void => {
  if (document.visibilityState !== 'hidden') return say();
  const seen = (): void => {
    if (document.visibilityState === 'hidden') return;
    document.removeEventListener('visibilitychange', seen);
    say();
  };
  return document.addEventListener('visibilitychange', seen);
};

const itemOf = (asked: KernelKeepRequest): KernelKeepItem => {
  if ('media' in asked) {
    const { media } = asked;
    return { id: media.id, name: media.originalName, category: kernelCategoryOf(media.mimeType), read: (signal) => readMedia(media, signal) };
  }
  const { link, title } = asked;
  return { id: `link:${link.kind}:${link.id}`, name: title, category: 'KEPT', link, read: async () => kernelLink(link, title) };
};

/** La feuille se monte elle-même, à la demande : aucun hôte permanent, donc rien au premier rendu de l'application. */
export const openKernelKeep = (asked: KernelKeepRequest, owner: string | null): Promise<void> => openSheet([itemOf(asked)], owner);

/** Reprend, coffre ouvert, ce qu'un lot arrêté n'a pas gardé (#24422). */
export const resumeKernelKeep = (): Promise<void> => openSheet(kernelSession.leftover.store.getState(), kernelSession.account());

/** `keptBefore` : l'ajout sans code vient d'être refusé, on ne le retente pas ; et ce qu'il avait déjà gardé. */
async function openSheet(items: readonly KernelKeepItem[], owner: string | null, keptBefore?: readonly KernelFolder[]): Promise<void> {
  const language = currentInterfaceLanguage();
  await loadKernelCatalog(language);
  if (owner === null || kernelSession.account() !== owner || items.length === 0) return;
  const text = kernelTextOf(language);
  const ended = (end: KernelKeepEnd): void =>
    whenSeen(() => {
      if (kernelSession.account() === owner) showFeedbackPill(keepEndPill(end, text, () => void openSheet(kernelSession.leftover.among(end.rest.map(({ id }) => id)), owner)));
    });
  const busy = (): void => showFeedbackPill({ id: `kernel-keep:${crypto.randomUUID()}`, kind: 'warning', message: text.say('kernel.web.sending') });
  const isTaken =
    keptBefore === undefined &&
    (await keepWithoutCode({ session: kernelSession, depositor: kernelDepositorOf(owner), owner, items, onEnd: ended, onBusy: busy, onCode: (rest, kept) => void openSheet(rest, owner, kept) }));
  if (isTaken || kernelSession.account() !== owner) return;
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  let isOpen = true;
  const close = (): void => {
    if (!isOpen) return;
    isOpen = false;
    // Fermer pendant un rendu de la feuille elle-même : React démonte au tour suivant.
    queueMicrotask(() => {
      root.unmount();
      container.remove();
    });
  };
  const openKernel = (): void => {
    close();
    navigate(href('kernel'));
  };
  root.render(<AccountKeep session={kernelSession} owner={owner} items={items} {...(keptBefore === undefined ? {} : { keptBefore })} text={text} onEnd={ended} onClose={close} onOpenKernel={openKernel} />);
}
