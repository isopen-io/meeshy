import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { apiDeps } from '@/lib/api/deps';
import { mediaLibraryAvailability } from '@/lib/api/media-library-availability';
import { sessionStore } from '@/lib/api/session';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { kernelOffer, type KernelKeepLot } from '@/lib/kernel/kernel-offer';
import type { PendingAttachment, PendingMark } from '@/lib/send/attachments';

import type { ComposerAttachmentPanelProps } from './composer-attachment-panel';

const LazyKernelPage = lazy(async () => {
  const [{ default: Page }, { kernelSession }, { useKernelAccount }] = await Promise.all([import('./composer-kernel-page'), import('@/lib/kernel/kernel'), import('./kernel/use-kernel-account')]);
  return {
    default: function AccountKernelPage(props: Omit<Parameters<typeof Page>[0], 'session' | 'names' | 'sendPasswordLink'>) {
      const { names, sendPasswordLink } = useKernelAccount();
      return <Page {...props} session={kernelSession} names={names} sendPasswordLink={sendPasswordLink} />;
    },
  };
});

/** Le panneau, son texte et ses lectures n'arrivent qu'au premier toucher : le fil n'en paie rien. */
const LazyOwnMedia = lazy(async () => {
  const language = currentInterfaceLanguage();
  const [{ default: Panel }, { kernelTextOf, loadKernelCatalog }, { fetchPiece }, { appQueryClient }, { keepMediaInKernel }] = await Promise.all([import('./composer-own-media-panel'), import('@/lib/i18n-kernel'), import('@/lib/media/save-piece'), import('@/lib/api/query-client'), import('@/lib/kernel/kernel-offer')]);
  await loadKernelCatalog(language);
  const deps = { client: appQueryClient, transport: apiDeps.transport, fetchPiece, kernel: { ...kernelOffer, keep: (lot: KernelKeepLot) => keepMediaInKernel(lot, 'publication').catch(() => undefined), Page: LazyKernelPage } };
  const text = kernelTextOf(language);
  return { default: (props: Omit<Parameters<typeof Panel>[0], 'deps' | 'text'>) => <Panel {...props} deps={deps} text={text} /> };
});

export type OwnMediaParams = {
  /** Le panneau d'ajout est déplié ; le replier referme aussi ce qu'on y avait ouvert. */
  readonly isOpen: boolean;
  readonly pending: readonly PendingAttachment[];
  readonly onJoin: (files: readonly File[], markOf: (file: File) => PendingMark) => void;
  readonly onLeave: (localId: string) => void;
};

/** CE QUE J'AI DÉJÀ DANS MEESHY (#21489) : une tuile du panneau d'ajout, et ce qu'elle ouvre à sa place. Un compte seulement. */
export function useOwnMedia({ isOpen, pending, onJoin, onLeave }: OwnMediaParams): { readonly tile: ComposerAttachmentPanelProps['ownMedia']; readonly panel: ReactNode; readonly zone: ReactNode } {
  const isRegistered = useStore(sessionStore, ({ session }) => session.status === 'authenticated');
  const [isShown, setIsShown] = useState(false);
  const [zone, setZone] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!isOpen || !isRegistered) setIsShown(false);
  }, [isOpen, isRegistered]);
  /* Une passerelle sans Scènes peut servir le Kernel : la tuile l'attend, et ne demande rien tant que les Scènes suffisent. */
  const [, setAnswered] = useState(false);
  useEffect(() => {
    if (!isOpen || !isRegistered || !mediaLibraryAvailability.isAbsent()) return;
    let isHere = true;
    void kernelOffer.prepare().then(() => isHere && setAnswered(kernelOffer.isOffered()));
    return () => {
      isHere = false;
    };
  }, [isOpen, isRegistered]);
  const isReturning = useRef(false);
  useEffect(() => {
    if (isShown || !isReturning.current) return;
    isReturning.current = false;
    document.querySelector<HTMLElement>('[data-composer-source="meeshy"]')?.focus();
  }, [isShown]);
  const back = (): void => {
    isReturning.current = true;
    setIsShown(false);
  };
  if (!isRegistered) return { tile: undefined, panel: null, zone: null };
  const hasSources = !mediaLibraryAvailability.isAbsent() || kernelOffer.isOffered();
  const leave = (sourceKey: string): void => pending.filter((piece) => piece.sourceKey === sourceKey).forEach(({ localId }) => onLeave(localId));
  return {
    tile: hasSources ? { onRequest: () => setIsShown(true) } : undefined,
    zone: isShown && isOpen ? <div ref={setZone} data-composer-staging /> : null,
    panel: isShown ? (
      <Suspense fallback={null}>
        <LazyOwnMedia attached={pending.map(({ sourceKey, localId }) => sourceKey ?? localId)} onJoin={onJoin} onLeave={leave} zone={zone} onBack={back} />
      </Suspense>
    ) : null,
  };
}
