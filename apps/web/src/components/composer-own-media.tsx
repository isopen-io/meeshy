import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { apiDeps } from '@/lib/api/deps';
import { sessionStore } from '@/lib/api/session';
import { pollComposeSourceStore } from '@/lib/polls/poll-compose-source';
import type { PendingAttachment, PendingMark } from '@/lib/send/attachments';
import { composerInsertStore } from '@/lib/view/composer-insert';

import type { ComposerAttachmentPanelProps } from './composer-attachment-panel';
import type { OwnMessage } from './composer-own-scenes';

/** Le panneau, son texte et ses lectures n'arrivent qu'au premier toucher : le fil n'en paie rien. */
const LazyOwnMedia = lazy(async () => {
  const panel = await import('./composer-own-media-account');
  await panel.prepareOwnMedia();
  return panel;
});

export type OwnMediaParams = {
  /** Le panneau d'ajout est déplié ; le replier referme aussi ce qu'on y avait ouvert. */
  readonly isOpen: boolean;
  /** Ce lecteur peut envoyer un fichier de son appareil. */
  readonly canBrowse: boolean;
  readonly pending: readonly PendingAttachment[];
  readonly message: OwnMessage;
  readonly onJoin: (files: readonly File[], markOf: (file: File) => PendingMark) => void;
  readonly onLeave: (localId: string) => void;
  /** Replie le panneau d'ajout. */
  readonly onClose: () => void;
};

/** CE QUE J'AI DÉJÀ DANS MEESHY (#21489) : une tuile du panneau d'ajout, et ce qu'elle ouvre à sa place. Un compte seulement. */
export function useOwnMedia({ isOpen, canBrowse, pending, message, onJoin, onLeave, onClose }: OwnMediaParams): { readonly tile: ComposerAttachmentPanelProps['ownMedia']; readonly panel: ReactNode; readonly zone: ReactNode } {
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
        <LazyOwnMedia links={conversationId === null ? null : { conversationId, deps: apiDeps, onLink: composerInsertStore.request }} message={message} canBrowse={canBrowse} attached={pending.map(({ sourceKey, localId }) => sourceKey ?? localId)} onJoin={onJoin} onLeave={leave} onClose={onClose} zone={zone} onBack={back} />
      </Suspense>
    ) : null,
  };
}
