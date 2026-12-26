import { createRoot } from 'react-dom/client';

import { currentCredential } from '@/lib/api/client';
import { kernelTextOf, loadKernelCatalog, type KernelText } from '@/lib/i18n-kernel';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { deviceFile, portraitShown, thumbnailOf } from '@/lib/kernel/device-file';
import { kernelDepositorOf, kernelSession } from '@/lib/kernel/kernel';
import { kernelCategoryOf, kernelLink, type KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelKeepEnd, KernelKeepItem } from '@/lib/kernel/kernel-keep-run';
import { prepareKept, type KeptFileReader } from '@/lib/kernel/kernel-kept-prepare';
import { previewOf } from '@/lib/kernel/kernel-kept-preview';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import { shownKernelName } from '@/lib/kernel/kernel-names';
import { lossOf } from '@/lib/kernel/kernel-leftover';
import type { KernelKeepRequest, KernelSharedRequest } from '@/lib/kernel/kernel-offer';
import type { KernelFolder } from '@/lib/kernel/kernel-wire';
import { sharedTextFile } from '@/lib/kernel/shared-text';
import { idleFetch, type IdleFetch } from '@/lib/media/idle-fetch';
import { fetchPiece, type SavableMedia } from '@/lib/media/save-piece';
import { showFeedbackPill, type FeedbackPill } from '@/lib/view/feedback-pill';
import { href, navigate } from '@/routes/route-table';

import { keepWithoutCode } from './kernel-deposit-door';
import { keptText, lossText, problemText } from './kernel-parts';
import { KernelKeepSheet, type KernelKeepSheetProps } from './kernel-keep-sheet';
import { useKernelAccount } from './use-kernel-account';

/** Aucun octet reçu pendant ce temps : le téléchargement est figé. Le média se reprend. */
const STALLED_MS = 60_000;

/** D'où vient ce qu'on garde, scellé dans son manifeste : le mot des apps (`KernelKeepSource`). */
const SOURCE = 'conversation';
const FROM_DEVICE = 'files';

/** Le fichier en mémoire seulement, jusqu'à son chiffrement : jamais sur le disque, jamais dans un cache. */
async function readFile(media: SavableMedia, signal: AbortSignal, { fetchImpl, isStalled }: IdleFetch): Promise<File | KernelProblem> {
  const fetched = await fetchPiece(media, { signal, cache: 'no-store', deps: { fetchImpl, credential: currentCredential } });
  if (fetched.status === 'failed') return isStalled() || fetched.notice === 'media.viewer.offline' ? 'offline' : 'generic';
  return new File([fetched.blob], fetched.fileName, { type: media.mimeType === '' ? fetched.blob.type : media.mimeType });
}

export async function readMedia(media: SavableMedia, signal: AbortSignal, text: KernelText, idle: IdleFetch = idleFetch(STALLED_MS)): Promise<KernelIncoming | KernelProblem> {
  const file = await readFile(media, signal, idle);
  return typeof file === 'string' ? file : deviceFile(file, text, SOURCE);
}

/** Un fichier d'un message entier (#26055), et sa vignette. */
const readKeptFile: KeptFileReader = async (media, { signal, withThumbnail }) => {
  const file = await readFile(media, signal, idleFetch(STALLED_MS));
  if (typeof file === 'string' || !withThumbnail) return typeof file === 'string' ? file : { blob: file };
  const thumbnail = await thumbnailOf(file);
  return { blob: file, ...(thumbnail === undefined ? {} : { thumbnail }) };
};

const AccountKeep = (props: Omit<KernelKeepSheetProps, 'names' | 'sendPasswordLink'>) => {
  const { names, sendPasswordLink } = useKernelAccount();
  return <KernelKeepSheet {...props} names={names} sendPasswordLink={sendPasswordLink} />;
};

/** Ce qu'un lot dit après sa feuille : gardé, ou ce qui manque et qu'un toucher reprend. Aucun nom : le coffre s'est refermé. */
export function keepEndPill(end: KernelKeepEnd, text: KernelText, again: () => void): FeedbackPill {
  const id = `kernel-keep:${crypto.randomUUID()}`;
  const total = end.kept.length + end.rest.length;
  const last = end.kept.at(-1);
  const action = { label: text.say('kernel.retry'), run: again };
  const lost = end.loss === undefined ? null : lossText(text, end.loss);
  if (lost !== null && end.rest.length === 0) return { id, kind: 'warning', message: lost };
  if (end.reason === 'kept' && last !== undefined) {
    const said = keptText(text, { total, last, already: end.already === true, isMessage: end.isMessage === true });
    return { id, kind: 'success', message: end.pieceOnly === true ? `${said}. ${text.say('kernel.kept.goes.pieceOnly')}` : said };
  }
  if (lossOf(end.rest) === 'unconfirmed') return { id, kind: 'warning', message: text.say('kernel.kept.maybeKept'), action };
  const why = end.reason === 'locked' || end.reason === 'kept' ? text.say('kernel.keep.interrupted') : end.reason === 'needs-code' ? null : problemText(text, end.reason);
  const count = end.kept.length === 0 && why === null ? text.count('kernel.web.keep.missing', total) : text.say('kernel.keep.partial', end.kept.length, total);
  return { id, kind: 'warning', message: [lost, why, count].filter((part) => part !== null).join(' '), action };
}

const textNow = async (): Promise<KernelText> => {
  const language = currentInterfaceLanguage();
  await loadKernelCatalog(language);
  return kernelTextOf(language);
};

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

const fileItem = (file: File, index: number, text: KernelText): KernelKeepItem => ({
  id: `file:${index}:${crypto.randomUUID()}`,
  name: shownKernelName({ name: file.name, mimeType: file.type, addedAtMs: Date.now() }, text),
  category: kernelCategoryOf(file.type),
  read: () => deviceFile(file, text, FROM_DEVICE),
});

/** Ce qu'une autre app a partagé fait un lot : ses fichiers, puis son texte en document. */
export const itemsOf = (asked: KernelKeepRequest | KernelSharedRequest, text: KernelText): readonly KernelKeepItem[] =>
  'files' in asked ? [...asked.files, ...(asked.text === undefined ? [] : [sharedTextFile(asked.text)])].map((file, index) => fileItem(file, index, text)) : [itemOf(asked, text)];

export const itemOf = (asked: KernelKeepRequest, text: KernelText): KernelKeepItem => {
  if ('media' in asked) {
    const { media, pieceOnly } = asked;
    const name = shownKernelName({ name: media.originalName, mimeType: media.mimeType, addedAtMs: Date.now() }, text);
    return { id: media.id, name, category: kernelCategoryOf(media.mimeType), ...(pieceOnly === undefined ? {} : { pieceOnly }), read: (signal) => readMedia({ ...media, originalName: name }, signal, text) };
  }
  if ('message' in asked) {
    const { message: source } = asked;
    return { id: `message:${source.message.id}`, name: source.authorName, category: 'KEPT', message: previewOf(source), read: (signal) => prepareKept(source, { file: readKeptFile, portrait: portraitShown }, signal) };
  }
  const { link, title } = asked;
  return { id: `link:${link.kind}:${link.id}`, name: title, category: 'KEPT', link, read: async () => kernelLink(link, title) };
};

/** La feuille se monte elle-même, à la demande : aucun hôte permanent, donc rien au premier rendu de l'application. */
export const openKernelKeep = async (asked: KernelKeepRequest | KernelSharedRequest, owner: string | null): Promise<void> => openSheet(itemsOf(asked, await textNow()), owner);

/** Reprend, coffre ouvert, ce qu'un lot arrêté n'a pas gardé (#24422). */
export const resumeKernelKeep = (): Promise<void> => openSheet(kernelSession.leftover.store.getState(), kernelSession.account());

/** `keptBefore` : l'ajout sans code vient d'être refusé, on ne le retente pas ; et ce qu'il avait déjà gardé. */
async function openSheet(items: readonly KernelKeepItem[], owner: string | null, keptBefore?: readonly KernelFolder[]): Promise<void> {
  const text = await textNow();
  if (owner === null || kernelSession.account() !== owner || items.length === 0) return;
  const isWhole = items.every(({ message }) => message !== undefined);
  const tell = (message: string): void => showFeedbackPill({ id: `kernel-keep:${crypto.randomUUID()}`, kind: 'warning', message });
  const ended = (end: KernelKeepEnd): void => {
    // La pastille survit au brouillon : elle ne tient que des identifiants, jamais ce qu'il portait.
    const ids = end.rest.map(({ id }) => id);
    const loss = lossOf(end.rest);
    const again = (): void => {
      const held = kernelSession.leftover.among(ids);
      if (held.length === 0 && loss !== null) tell(lossText(text, loss));
      else void openSheet(held, owner);
    };
    const pill = keepEndPill(end, text, again);
    whenSeen(() => (kernelSession.account() === owner ? showFeedbackPill(pill) : undefined));
  };
  const busy = (): void => tell(text.say(isWhole ? 'kernel.kept.inProgress' : 'kernel.web.sending'));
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
