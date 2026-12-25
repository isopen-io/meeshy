import { useInfiniteQuery, type QueryClient } from '@tanstack/react-query';
import { Suspense, useEffect, useRef, useState, type ComponentType } from 'react';

import { GlyphSvg } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { MeeshyChipRow } from '@/components/kit/meeshy-chip-row';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { MeeshySegmented } from '@/components/kit/meeshy-segmented';
import type { HttpTransport } from '@/lib/api/http';
import { keepableOf, mediaLibraryQueryOptions, type SceneKind, type SceneMedia } from '@/lib/api/media-library';
import { attachmentSrc } from '@/lib/api/media-url';
import type { KernelKey, KernelText } from '@/lib/i18n-kernel';
import type { KernelKeepLot } from '@/lib/kernel/kernel-offer';
import { clockOf } from '@/lib/kernel/kernel-screen-laws';
import type { fetchPiece } from '@/lib/media/save-piece';
import type { PendingMark } from '@/lib/send/attachments';
import { useHoldOrTap } from '@/lib/view/use-hold-or-tap';

import { CARD, FOCUS, HeaderButton, INK_2, KernelTextProvider, TextButton, useKernelText } from './kernel/kernel-parts';

export type OwnMediaDeps = {
  readonly client: QueryClient;
  readonly transport: Pick<HttpTransport, 'request'>;
  readonly fetchPiece: (media: SceneMedia) => ReturnType<typeof fetchPiece>;
  readonly kernel: OwnKernel;
};

/** My Kernel, s'il est servi à ce compte ; sa page et son moteur ne se chargent qu'en ouvrant l'onglet. */
export type OwnKernel = {
  readonly isOffered: () => boolean;
  readonly prepare: () => Promise<void>;
  /** Ouvre « Ajouter au Kernel » sur une de mes publications, ou un seul de ses médias. */
  readonly keep: (lot: KernelKeepLot) => Promise<void>;
  readonly Page: ComponentType<PageProps & { readonly onExit: () => void }>;
};

export type OwnMediaPanelProps = {
  readonly deps: OwnMediaDeps;
  readonly text: KernelText;
  /** Les sources des pièces déjà jointes, dans l'ordre de l'envoi. */
  readonly attached: readonly string[];
  readonly onJoin: (files: readonly File[], markOf: (file: File) => PendingMark) => void;
  readonly onLeave: (sourceKey: string) => void;
  /** Rend les portes du panneau d'ajout. */
  readonly onBack: () => void;
};

type PageProps = Omit<OwnMediaPanelProps, 'text' | 'onBack'>;

const KINDS: readonly SceneKind[] = ['story', 'reel', 'post'];
const KIND_NAMES: Readonly<Record<SceneKind, KernelKey>> = { story: 'kernel.web.space.story', reel: 'kernel.web.space.reel', post: 'kernel.web.space.post' };

const keyOf = ({ id }: SceneMedia): string => `scene:${id}`;

const pictureOf = ({ thumbnailUrl, mimeType, fileUrl }: SceneMedia): string | null => {
  const source = thumbnailUrl ?? (mimeType.startsWith('image/') ? fileUrl : null);
  return source === null ? null : attachmentSrc(source);
};

function SceneTile({ media, rank, isComing, onPress, onKeep }: { readonly media: SceneMedia; readonly rank: number; readonly isComing: boolean; readonly onPress: () => void; readonly onKeep: (() => void) | null }) {
  const text = useKernelText();
  const press = useHoldOrTap<HTMLButtonElement>({ onTap: onPress, onHold: onKeep });
  const picture = pictureOf(media);
  const name = text.say('kernel.web.space.tile', new Date(media.postedAt).toLocaleDateString(text.language, { dateStyle: 'medium' }));
  const isAttached = rank > 0;
  return (
    <button type="button" data-scene-media={media.id} aria-label={isAttached ? `${name}, ${text.say('kernel.web.space.attached', rank)}` : name} aria-pressed={isAttached} aria-busy={isComing} {...press} {...(onKeep === null ? {} : { 'aria-keyshortcuts': 'Shift+F10', 'aria-description': text.say('kernel.keep.action') })} className={`btn-press relative grid aspect-square place-items-center overflow-hidden rounded-field ${FOCUS}`} style={{ ...CARD, ...INK_2, outlineColor: 'var(--accent)', WebkitTouchCallout: 'none' }}>
      {picture === null ? <GlyphSvg glyph={media.mimeType.startsWith('video/') ? KERNEL_GLYPHS.videoCamera : GLYPHS.image} size={26} /> : <img src={picture} alt="" loading="lazy" draggable={false} className="size-full object-cover" />}
      {media.durationMs === undefined ? null : (
        <span className="absolute end-1 bottom-1 rounded-chip px-1.5 text-chip tabular-nums" style={{ backgroundColor: 'var(--color-scrim-strong)', color: 'var(--color-on-media)' }}>
          {clockOf(media.durationMs)}
        </span>
      )}
      {isAttached ? (
        <span aria-hidden="true" className="absolute start-1 top-1 grid size-6 place-items-center rounded-full text-chip font-bold tabular-nums text-ios-on-brand" style={{ backgroundColor: 'var(--accent)' }}>
          {rank.toLocaleString(text.language)}
        </span>
      ) : null}
      {isComing ? (
        <span className="absolute inset-0 grid place-items-center" style={{ backgroundColor: 'var(--color-scrim)' }}>
          <MeeshyProgressRing label={name} diameter={32} tint={{ solid: 'var(--color-on-media)' }} />
        </span>
      ) : null}
    </button>
  );
}

/** Joindre un média de mes Scènes : ses octets descendent, puis il entre dans la sélection sous sa source. */
function useJoining({ deps, attached, onJoin, onLeave }: PageProps) {
  const [coming, setComing] = useState<readonly string[]>([]);
  const [hasFailed, setHasFailed] = useState(false);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  const join = async (media: SceneMedia): Promise<void> => {
    const sourceKey = keyOf(media);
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

/** L'onglet Meeshy : les médias de mes stories, réels et publications, à joindre d'un toucher (#21489, écran P4). */
function MeeshyPage(props: PageProps & { readonly canKeep: boolean }) {
  const text = useKernelText();
  const { deps, attached, canKeep } = props;
  const [kind, setKind] = useState<SceneKind>('story');
  const scenes = useInfiniteQuery(mediaLibraryQueryOptions(deps, kind), deps.client);
  const { coming, hasFailed, join } = useJoining(props);
  const items = scenes.data?.pages.flatMap((page) => page.items) ?? [];
  const keepOf = (media: SceneMedia): (() => void) | null => {
    const lot = canKeep ? keepableOf(media, items) : null;
    return lot === null ? null : () => void deps.kernel.keep(lot);
  };
  const chips = KINDS.map((id) => ({ id, title: text.say(KIND_NAMES[id]), probe: { 'data-scene-kind': id } as const }));
  return (
    <div className="grid content-start gap-3">
      <MeeshyChipRow chips={chips} selection={[kind]} label={text.say('kernel.web.space.filters')} surface="theme" onChange={(_, tapped) => setKind(KINDS.find((id) => id === tapped) ?? 'story')} />
      {hasFailed ? (
        <p role="alert" className="text-center text-caption" style={{ color: 'var(--color-error)' }}>
          {text.say('kernel.web.space.joinFailed')}
        </p>
      ) : null}
      {items.length > 0 ? (
        <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
          {items.map((media) => (
            <SceneTile key={media.id} media={media} rank={attached.indexOf(keyOf(media)) + 1} isComing={coming.includes(keyOf(media))} onPress={() => void join(media)} onKeep={keepOf(media)} />
          ))}
        </div>
      ) : (
        <div role="status" className="grid justify-items-center gap-2 py-10 text-center text-body" style={INK_2}>
          {scenes.isPending ? <MeeshyProgressRing label={text.say('kernel.web.space.loading')} diameter={40} tint={{ solid: 'var(--accent)' }} /> : <p>{text.say(scenes.isError ? 'kernel.web.space.error' : 'kernel.web.space.empty')}</p>}
          {scenes.isError ? (
            <button type="button" data-scene-retry onClick={() => void scenes.refetch()} className={`btn-press min-h-11 rounded-chip px-4 font-medium ${FOCUS}`} style={{ color: 'var(--accent)' }}>
              {text.say('kernel.retry')}
            </button>
          ) : null}
        </div>
      )}
      {scenes.hasNextPage ? <NextPage isLoading={scenes.isFetchingNextPage} onReach={() => void scenes.fetchNextPage()} /> : null}
    </div>
  );
}

/** La suite se demande quand la fin de la grille paraît ; le bouton reste pour le clavier et les navigateurs sans observateur. */
function NextPage({ isLoading, onReach }: { readonly isLoading: boolean; readonly onReach: () => void }) {
  const text = useKernelText();
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(onReach);
  latest.current = onReach;
  useEffect(() => {
    if (isLoading || ref.current === null || typeof IntersectionObserver === 'undefined') return;
    const watcher = new IntersectionObserver((seen) => seen.some(({ isIntersecting }) => isIntersecting) && latest.current());
    watcher.observe(ref.current);
    return () => watcher.disconnect();
  }, [isLoading]);
  return (
    <div ref={ref} data-scene-end className="grid justify-items-center">
      <TextButton disabled={isLoading} onClick={onReach} data="scene-more">
        {text.say('kernel.web.space.more')}
      </TextButton>
    </div>
  );
}

/** Une passerelle sans Kernel ⇒ pas d'onglet ; la réponse peut arriver pendant que le panneau est ouvert. */
function useKernelOffered({ isOffered, prepare }: OwnKernel): boolean {
  const [offered, setOffered] = useState(isOffered);
  useEffect(() => {
    let isHere = true;
    void prepare().then(() => isHere && setOffered(isOffered()));
    return () => {
      isHere = false;
    };
  }, [isOffered, prepare]);
  return offered;
}

type Tab = 'meeshy' | 'kernel';
/** Deux noms de marque : les mêmes dans toutes les langues. */
const TABS: readonly { readonly id: Tab; readonly title: string; readonly marker: { readonly name: 'data-own-tab'; readonly value: string } }[] = [
  { id: 'meeshy', title: 'Meeshy', marker: { name: 'data-own-tab', value: 'meeshy' } },
  { id: 'kernel', title: 'My Kernel', marker: { name: 'data-own-tab', value: 'kernel' } },
];

/** Ce que j'ai déjà dans Meeshy, sous la barre de saisie : le panneau reste ouvert pendant qu'on choisit. */
export default function OwnMediaPanel({ text, onBack, ...page }: OwnMediaPanelProps) {
  const { Page } = page.deps.kernel;
  const isOffered = useKernelOffered(page.deps.kernel);
  const [tab, setTab] = useState<Tab>('meeshy');
  const shown = isOffered ? tab : 'meeshy';
  return (
    <KernelTextProvider value={text}>
      <section data-own-media className="flex flex-col" style={{ maxHeight: 'min(56dvh, 520px)' }}>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
          {shown === 'kernel' ? (
            <Suspense fallback={null}>
              <Page {...page} onExit={() => setTab('meeshy')} />
            </Suspense>
          ) : (
            <MeeshyPage {...page} canKeep={isOffered} />
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 px-2 pb-2">
          <HeaderButton glyph={GLYPHS.caretLeft} mirrored label={text.say('kernel.setup.back')} onClick={onBack} data="own-media-back" />
          {isOffered ? <MeeshySegmented label={text.say('kernel.web.space.tabs')} role="tabs" tone="theme" value={shown} onChange={setTab} options={TABS} className="flex-1" /> : null}
        </div>
      </section>
    </KernelTextProvider>
  );
}
