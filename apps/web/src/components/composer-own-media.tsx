import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { apiDeps } from '@/lib/api/deps';
import { sessionStore } from '@/lib/api/session';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { kernelOffer, type KernelKeepLot, type KernelKeepSource } from '@/lib/kernel/kernel-offer';
import { pollComposeSourceStore } from '@/lib/polls/poll-compose-source';
import type { PendingAttachment, PendingMark } from '@/lib/send/attachments';
import { composerInsertStore } from '@/lib/view/composer-insert';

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
  const deps = { client: appQueryClient, transport: apiDeps.transport, fetchPiece, kernel: { ...kernelOffer, keep: (lot: KernelKeepLot, source: KernelKeepSource) => keepMediaInKernel(lot, source).catch(() => undefined), Page: LazyKernelPage } };
  const text = kernelTextOf(language);
  return { default: (props: Omit<Parameters<typeof Panel>[0], 'deps' | 'text'>) => <Panel {...props} deps={deps} text={text} /> };
});

export type OwnMediaParams = {
  /** Le panneau d'ajout est déplié ; le replier referme aussi ce qu'on y avait ouvert. */
  readonly isOpen: boolean;
  /** Ce lecteur peut envoyer un fichier de son appareil. */
  readonly canBrowse: boolean;
  readonly pending: readonly PendingAttachment[];
  readonly onJoin: (files: readonly File[], markOf: (file: File) => PendingMark) => void;
  readonly onLeave: (localId: string) => void;
};

/** CE QUE J'AI DÉJÀ DANS MEESHY (#21489) : une tuile du panneau d'ajout, et ce qu'elle ouvre à sa place. Un compte seulement. */
export function useOwnMedia({ isOpen, canBrowse, pending, onJoin, onLeave }: OwnMediaParams): { readonly tile: ComposerAttachmentPanelProps['ownMedia']; readonly panel: ReactNode; readonly zone: ReactNode } {
  const isRegistered = useStore(sessionStore, ({ session }) => session.status === 'authenticated');
  const [isShown, setIsShown] = useState(false);
  const [zone, setZone] = useState<HTMLElement | null>(null);
  /* Les liens ne se lisent que par conversation : celle du fil ouvert, jamais une conversation chiffrée de bout en bout. */
  const conversationId = useStore(pollComposeSourceStore, (source) => source.conversationId);
  useEffect(() => {
    if (!isOpen || !isRegistered) setIsShown(false);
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
  const leave = (sourceKey: string): void => pending.filter((piece) => piece.sourceKey === sourceKey).forEach(({ localId }) => onLeave(localId));
  return {
    tile: { onRequest: () => setIsShown(true) },
    zone: isShown && isOpen ? <div ref={setZone} data-composer-staging /> : null,
    panel: isShown ? (
      <Suspense fallback={null}>
        <LazyOwnMedia links={conversationId === null ? null : { conversationId, deps: apiDeps, onLink: composerInsertStore.request }} canBrowse={canBrowse} attached={pending.map(({ sourceKey, localId }) => sourceKey ?? localId)} onJoin={onJoin} onLeave={leave} zone={zone} onBack={back} />
      </Suspense>
    ) : null,
  };
}
