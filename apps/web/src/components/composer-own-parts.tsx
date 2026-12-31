import type { QueryClient, UseInfiniteQueryResult } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ComponentType } from 'react';

import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import type { HttpTransport } from '@/lib/api/http';
import type { KernelKey } from '@/lib/i18n-kernel';
import type { KernelChatsPlace } from '@/lib/kernel/kernel-chats-door';
import type { KernelKeepRequest } from '@/lib/kernel/kernel-offer';
import type { fetchPiece, SavableMedia } from '@/lib/media/save-piece';
import type { PendingMark } from '@/lib/send/attachments';
import { useDebouncedValue } from '@/lib/view/use-media-hub-index';

import { INK_2, LoadProblem, useKernelText } from './kernel/kernel-parts';
import { NextPage } from './kernel/kernel-paging';

/** Un média déjà dans Meeshy : une de mes Scènes, ou un fichier d'une de mes conversations. */
export type SpaceMedia = SavableMedia & { readonly postedAt: number };

/** My Kernel, s'il est servi à ce compte ; sa page et son moteur ne se chargent qu'en ouvrant l'onglet. */
export type OwnKernel = {
  readonly isOffered: () => boolean;
  /** Le lien d'une publication se garde aussi (#26059). */
  readonly keepsLinks: () => boolean;
  readonly prepare: () => Promise<void>;
  /** Ouvre « Ajouter au Kernel » sur ce qu'une tuile montre. */
  readonly keep: (asked: KernelKeepRequest) => Promise<void>;
  /** D'un message gardé à sa conversation. */
  readonly openConversation: (place: KernelChatsPlace) => void;
  readonly Page: ComponentType<OwnPageProps & { readonly onExit: () => void; readonly onOpenConversation: (place: KernelChatsPlace) => void }>;
};

export type OwnMediaDeps = {
  readonly client: QueryClient;
  readonly transport: Pick<HttpTransport, 'request'>;
  readonly fetchPiece: (media: SpaceMedia) => ReturnType<typeof fetchPiece>;
  readonly kernel: OwnKernel;
};

export type OwnPageProps = {
  readonly deps: OwnMediaDeps;
  /** Les sources des pièces déjà jointes, dans l'ordre de l'envoi. */
  readonly attached: readonly string[];
  readonly onJoin: (files: readonly File[], markOf: (file: File) => PendingMark) => void;
  readonly onLeave: (sourceKey: string) => void;
  /** Au-dessus de la ligne de saisie : ce qui se prépare y paraît. */
  readonly zone?: HTMLElement | null;
};

/** Joindre un média de Meeshy : ses octets descendent, puis il entre dans la sélection sous sa source. */
export function useJoining({ deps, attached, onJoin, onLeave }: OwnPageProps) {
  const [coming, setComing] = useState<readonly string[]>([]);
  const [hasFailed, setHasFailed] = useState(false);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  const join = async (media: SpaceMedia, sourceKey: string): Promise<void> => {
    if (attached.includes(sourceKey)) return onLeave(sourceKey);
    if (coming.includes(sourceKey)) return;
    setHasFailed(false);
    setComing((list) => [...list, sourceKey]);
    const piece = await deps.fetchPiece(media).catch(() => null);
    if (!isHere.current) return;
    setComing((list) => list.filter((key) => key !== sourceKey));
    if (piece === null || piece.status === 'failed') return setHasFailed(true);
    onJoin([new File([piece.blob], piece.fileName, { type: media.mimeType, lastModified: media.postedAt })], () => ({ sourceKey }));
  };
  return { coming, hasFailed, join };
}

const TYPING_REST_MS = 300;

/** Une recherche part quand la frappe se repose ; un champ vidé rend sa liste aussitôt, comme sur l'iPhone. */
export function useSearchTerm(typed: string): string {
  const term = typed.trim();
  const rested = useDebouncedValue(term, term === '' ? 0 : TYPING_REST_MS);
  return term === '' ? '' : rested;
}

export function SearchField({ label, value, onChange }: { readonly label: string; readonly value: string; readonly onChange: (value: string) => void }) {
  return (
    <input
      type="search"
      data-own-search
      value={value}
      onInput={(event) => onChange(event.currentTarget.value)}
      onChange={() => undefined}
      placeholder={label}
      aria-label={label}
      enterKeyHint="search"
      className="min-h-11 w-full rounded-full px-4 text-body"
      style={{ backgroundColor: 'var(--color-ios-fill)', color: 'var(--color-ios-ink)', textOverflow: 'ellipsis' }}
    />
  );
}

export function JoinFailure() {
  const text = useKernelText();
  return (
    <p role="alert" className="text-center text-caption" style={{ color: 'var(--color-error)' }}>
      {text.say('kernel.web.space.joinFailed')}
    </p>
  );
}

type Listing = Pick<UseInfiniteQueryResult, 'fetchStatus' | 'isPending' | 'isError' | 'hasNextPage' | 'isFetchNextPageError' | 'isFetchingNextPage' | 'fetchNextPage' | 'refetch'>;

/** Hors ligne, la demande attend le réseau et repartira seule : rien ne tourne en attendant, et rien n'est à retoucher. */
const isCut = ({ fetchStatus }: Pick<Listing, 'fetchStatus'>): boolean => fetchStatus === 'paused';

export function Quiet({ children }: { readonly children: string }) {
  return (
    <p role="status" className="py-10 text-center text-body" style={INK_2}>
      {children}
    </p>
  );
}

/** Rien à montrer : ce qui bloque, la suite qui descend encore, ou rien du tout — le vide ne se dit que là. */
export function EmptyListing({ listing, empty, problem, isSettled = true }: { readonly listing: Listing; readonly empty: string; readonly problem: KernelKey; /** La réponse porte bien sur ce qui est demandé ; sinon elle descend encore. */ readonly isSettled?: boolean }) {
  const text = useKernelText();
  if (isCut(listing)) return <LoadProblem message={text.say('kernel.web.offline')} onRetry={null} />;
  if (listing.isError && !listing.isFetchNextPageError) return <LoadProblem message={text.say(problem)} onRetry={() => void listing.refetch()} data="scene-retry" />;
  if (listing.isFetchNextPageError) return null;
  if (isSettled && !listing.isPending && !listing.hasNextPage) return <Quiet>{empty}</Quiet>;
  return (
    <div role="status" className="grid justify-items-center py-10">
      <MeeshyProgressRing label={text.say('kernel.web.space.loading')} diameter={40} tint={{ solid: 'var(--accent)' }} />
    </div>
  );
}

/** La fin d'une liste : sa suite, ou ce qui l'a empêchée. */
export function ListingEnd({ listing, problem }: { readonly listing: Listing; readonly problem: KernelKey }) {
  const text = useKernelText();
  if (!listing.hasNextPage) return null;
  const obstacle = isCut(listing) ? 'kernel.web.offline' : listing.isFetchNextPageError ? problem : null;
  return <NextPage isLoading={listing.isFetchingNextPage || isCut(listing)} problem={obstacle === null ? null : text.say(obstacle)} onReach={() => void listing.fetchNextPage()} />;
}
