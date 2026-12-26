import { useInfiniteQuery } from '@tanstack/react-query';
import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { MeeshyChipRow } from '@/components/kit/meeshy-chip-row';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { MeeshySegmented } from '@/components/kit/meeshy-segmented';
import { mediaLibraryAvailability } from '@/lib/api/media-library-availability';
import { keepableOf, mediaLibraryQueryOptions, pictureOf, scenesInOrder, type SceneKind, type SceneMedia } from '@/lib/api/media-library';
import type { KernelKey, KernelText } from '@/lib/i18n-kernel';
import { clockOf } from '@/lib/kernel/kernel-screen-laws';
import { servedSpaceFilters, SPACE_SOURCES, type SpaceFilter } from '@/lib/view/meeshy-space';
import { useHoldOrTap } from '@/lib/view/use-hold-or-tap';

import { ConversationLinksPage, ConversationMediaPage, type OwnLinks } from './composer-own-conversations';
import { EmptyListing, JoinFailure, ListingEnd, useJoining, type OwnKernel, type OwnPageProps } from './composer-own-parts';
import { CARD, FOCUS, HeaderButton, INK, INK_2, KernelTextProvider, kindName, QUIET_FOCUS, RankBadge, useFocusWhenLost, useKernelText } from './kernel/kernel-parts';

export type { OwnMediaDeps } from './composer-own-parts';

export type OwnMediaPanelProps = OwnPageProps & {
  readonly text: KernelText;
  /** Les liens de la conversation ouverte ; `null` hors d'une conversation, ou quand la passerelle ne peut pas les lire. */
  readonly links: OwnLinks | null;
  /** Ce lecteur peut envoyer un fichier : « Parcourir les fichiers » a un effet. */
  readonly canBrowse: boolean;
  /** Rend les portes du panneau d'ajout. */
  readonly onBack: () => void;
  /** Replie tout le panneau : on part lire une conversation. */
  readonly onClose: () => void;
};

const FILTER_NAMES: Readonly<Record<SpaceFilter, KernelKey>> = {
  scene: 'kernel.web.space.scene',
  story: 'kernel.web.space.story',
  reel: 'kernel.web.space.reel',
  post: 'kernel.web.space.post',
  conversation: 'kernel.web.conversations',
  media: 'kernel.web.space.media',
  audio: 'kernel.category.audio',
  document: 'kernel.category.document',
  link: 'kernel.web.space.link',
};

const keyOf = ({ id }: SceneMedia): string => `scene:${id}`;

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
        <span className="absolute start-1 top-1">
          <RankBadge rank={rank} />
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

/** Les médias de mes stories, réels et publications, à joindre d'un toucher (#21489, écran P4). */
function ScenesPage({ kinds, canKeep, onAbsent, ...props }: OwnPageProps & { readonly kinds: readonly SceneKind[]; readonly canKeep: boolean; readonly onAbsent: () => void }) {
  const text = useKernelText();
  const { deps, attached } = props;
  const scenes = useInfiniteQuery(mediaLibraryQueryOptions(deps, kinds), deps.client);
  useEffect(() => {
    if (mediaLibraryAvailability.isAbsent()) onAbsent();
  }, [scenes.data, onAbsent]);
  const { coming, hasFailed, join } = useJoining(props);
  const pages = scenes.data?.pages;
  const loaded = useMemo(() => pages?.flatMap((page) => page.items) ?? [], [pages]);
  const items = useMemo(() => scenesInOrder(pages ?? []), [pages]);
  const keepOf = (media: SceneMedia): (() => void) | null => {
    const link = canKeep && deps.kernel.keepsLinks() ? keepableOf(media, loaded) : null;
    return link === null ? null : () => void deps.kernel.keep({ link, title: media.excerpt || text.say(kindName(link)) });
  };
  return (
    <div className="grid content-start gap-3">
      {hasFailed ? <JoinFailure /> : null}
      {items.length > 0 ? (
        <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
          {items.map((media) => (
            <SceneTile key={media.id} media={media} rank={attached.indexOf(keyOf(media)) + 1} isComing={coming.includes(keyOf(media))} onPress={() => void join(media, keyOf(media))} onKeep={keepOf(media)} />
          ))}
        </div>
      ) : (
        <EmptyListing listing={scenes} empty={text.say('kernel.web.space.empty')} problem="kernel.web.space.error" />
      )}
      <ListingEnd listing={scenes} problem="kernel.web.space.error" />
    </div>
  );
}

/** Le sélecteur de fichiers de l'appareil : il n'a plus de tuile à lui dans le panneau d'ajout (#23089). */
function BrowseFiles({ onJoin }: Pick<OwnPageProps, 'onJoin'>) {
  const text = useKernelText();
  return (
    <label data-own-browse className="btn-press flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-chip px-4 text-body font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2" style={{ ...CARD, ...INK, outlineColor: 'var(--accent)' }}>
      <Glyph name="file" size={18} />
      {text.say('kernel.web.space.browse')}
      <input
        type="file"
        multiple
        className="sr-only"
        onChange={(event) => {
          onJoin([...(event.currentTarget.files ?? [])], () => ({}));
          event.currentTarget.value = '';
        }}
      />
    </label>
  );
}

/** L'onglet Meeshy : mes Scènes, les médias de mes conversations, leurs liens, et les fichiers de l'appareil. */
function MeeshyPage({ links, canBrowse, canKeep, ...props }: OwnPageProps & Pick<OwnMediaPanelProps, 'links' | 'canBrowse'> & { readonly canKeep: boolean }) {
  const text = useKernelText();
  const [hasScenes, setHasScenes] = useState(() => !mediaLibraryAvailability.isAbsent());
  const forgetScenes = useCallback(() => setHasScenes(false), []);
  const filters = servedSpaceFilters({ hasScenes, hasLinks: links !== null });
  const [chosen, setChosen] = useState<SpaceFilter>('scene');
  const filter = filters.find((id) => id === chosen) ?? filters[0] ?? 'conversation';
  const source = SPACE_SOURCES[filter];
  const chips = filters.map((id) => ({ id, title: text.say(FILTER_NAMES[id]), probe: { 'data-space-filter': id } as const }));
  return (
    <div className="grid content-start gap-3">
      <MeeshyChipRow chips={chips} selection={[filter]} label={text.say('kernel.web.space.filters')} surface="theme" onChange={(_, tapped) => setChosen(filters.find((id) => id === tapped) ?? filter)} />
      {canBrowse ? <BrowseFiles onJoin={props.onJoin} /> : null}
      {source.from === 'scenes' ? (
        <ScenesPage {...props} kinds={source.kinds} canKeep={canKeep} onAbsent={forgetScenes} />
      ) : source.from === 'conversations' ? (
        <ConversationMediaPage {...props} family={source.family} canKeep={canKeep} />
      ) : links !== null ? (
        <ConversationLinksPage links={links} client={props.deps.client} />
      ) : null}
    </div>
  );
}

/** Une passerelle sans Kernel ⇒ pas d'onglet ; la réponse peut arriver pendant que le panneau est ouvert. */
function useKernelOffered({ isOffered, prepare }: OwnKernel): boolean {
  const [offer, setOffer] = useState(isOffered);
  useEffect(() => {
    let isHere = true;
    void prepare().then(() => isHere && setOffer(isOffered()));
    return () => {
      isHere = false;
    };
  }, [isOffered, prepare]);
  return offer;
}

type Tab = 'meeshy' | 'kernel';
/** Deux noms de marque : les mêmes dans toutes les langues. */
const TABS: readonly { readonly id: Tab; readonly title: string; readonly marker: { readonly name: 'data-own-tab'; readonly value: string } }[] = [
  { id: 'meeshy', title: 'Meeshy', marker: { name: 'data-own-tab', value: 'meeshy' } },
  { id: 'kernel', title: 'Kernel', marker: { name: 'data-own-tab', value: 'kernel' } },
];

/** Ce que j'ai déjà dans Meeshy, sous la barre de saisie : le panneau reste ouvert pendant qu'on choisit. */
export default function OwnMediaPanel({ text, links, canBrowse, onBack, onClose, ...page }: OwnMediaPanelProps) {
  const { Page } = page.deps.kernel;
  const hasKernel = useKernelOffered(page.deps.kernel);
  const [chosen, setChosen] = useState<Tab>('meeshy');
  const shown = hasKernel ? chosen : 'meeshy';
  const id = useId();
  const body = useRef<HTMLDivElement>(null);
  useFocusWhenLost(body);
  const title = TABS.find((tab) => tab.id === shown)?.title;
  const named = hasKernel ? { role: 'tabpanel', id } : { role: 'group' };
  return (
    <KernelTextProvider value={text}>
      <section data-own-media className="flex flex-col" style={{ maxHeight: 'min((100dvh - var(--keyboard-inset, 0px)) * 0.56, 520px)' }}>
        <div ref={body} tabIndex={-1} {...named} aria-label={title} data-own-body className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 ${QUIET_FOCUS}`}>
          {shown === 'kernel' ? (
            <Suspense fallback={null}>
              <Page
                {...page}
                onExit={() => setChosen('meeshy')}
                onOpenConversation={(place) => {
                  onClose();
                  page.deps.kernel.openConversation(place);
                }}
              />
            </Suspense>
          ) : (
            <MeeshyPage {...page} links={links} canBrowse={canBrowse} canKeep={hasKernel} />
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 px-2 pb-2">
          <HeaderButton glyph={GLYPHS.caretLeft} mirrored label={text.say('kernel.setup.back')} onClick={onBack} data="own-media-back" />
          {hasKernel ? <MeeshySegmented label={text.say('kernel.web.space.tabs')} role="tabs" tone="theme" value={shown} onChange={setChosen} options={TABS.map((tab) => ({ ...tab, controls: id }))} className="flex-1" /> : null}
        </div>
      </section>
    </KernelTextProvider>
  );
}
