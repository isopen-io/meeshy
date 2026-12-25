import { createRoot } from 'react-dom/client';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { deviceFile } from '@/lib/kernel/device-file';
import { kernelSession } from '@/lib/kernel/kernel';
import type { KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import type { KernelKeepLot, KernelKeepSource } from '@/lib/kernel/kernel-offer';
import { fetchPiece, type SavableMedia } from '@/lib/media/save-piece';
import { href, navigate } from '@/routes/route-table';

import { KernelKeepSheet, type KernelKeepSheetProps } from './kernel-keep-sheet';
import { useKernelAccount } from './use-kernel-account';

/** Le média en mémoire seulement, jusqu'à son chiffrement : jamais un fichier, jamais un cache. */
async function readMedia(media: SavableMedia, source: KernelKeepSource, signal: AbortSignal): Promise<KernelIncoming | KernelProblem> {
  const fetched = await fetchPiece(media, { signal, cache: 'no-store' });
  if (fetched.status === 'failed') return fetched.notice === 'media.viewer.offline' ? 'offline' : 'generic';
  const type = media.mimeType === '' ? fetched.blob.type : media.mimeType;
  return deviceFile(new File([fetched.blob], fetched.fileName, { type }), source);
}

const AccountKeep = (props: Omit<KernelKeepSheetProps, 'names' | 'sendPasswordLink'>) => {
  const { names, sendPasswordLink } = useKernelAccount();
  return <KernelKeepSheet {...props} names={names} sendPasswordLink={sendPasswordLink} />;
};

/** La feuille se monte elle-même, à la demande : aucun hôte permanent, donc rien au premier rendu de l'application. */
export async function openKernelKeep({ lot, source, owner }: { readonly lot: KernelKeepLot; readonly source: KernelKeepSource; readonly owner: string | null }): Promise<void> {
  const language = currentInterfaceLanguage();
  await loadKernelCatalog(language);
  if (owner === null || kernelSession.account() !== owner) return;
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
  root.render(<AccountKeep session={kernelSession} owner={owner} items={lot.medias.map((media) => ({ id: media.id, name: media.originalName, read: (signal) => readMedia(media, source, signal) }))} {...(lot.shown === undefined ? {} : { shown: lot.shown })} text={kernelTextOf(language)} onClose={close} onOpenKernel={openKernel} />);
}
