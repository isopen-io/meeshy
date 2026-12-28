import { useInfiniteQuery, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useState } from 'react';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { mediaLibraryAvailability } from '@/lib/api/media-library-availability';
import { keepableOf, mediaLibraryQueryOptions, pictureOf, scenesInOrder, type SceneCursors, type SceneKind, type SceneMedia, type ScenesPage as ScenesAnswer } from '@/lib/api/media-library';
import type { KernelText } from '@/lib/i18n-kernel';
import { clockOf } from '@/lib/kernel/kernel-screen-laws';
import { dateRailIsShown } from '@/lib/view/date-rail';
import { holdsCard, sceneCardOf, sceneMonthsOf, sceneSectionsOf, searchIsOffered, searchScenes, toggleCard, type SceneSection } from '@/lib/view/meeshy-space';
import { useHoldOrTap } from '@/lib/view/use-hold-or-tap';

import { DATE_RAIL_ROOM, DateRail } from './composer-own-date-rail';
import { EmptyListing, JoinFailure, ListingEnd, SearchField, useJoining, useSearchTerm, type OwnPageProps } from './composer-own-parts';
import { CARD, FOCUS, INK_2, kindName, RankBadge, useKernelText } from './kernel/kernel-parts';

/** Le message en cours d'écriture : son texte, et de quoi le changer sans prendre le focus au panneau. */
export type OwnMessage = { readonly text: string; readonly onText: (next: string) => void };

const keyOf = ({ id }: SceneMedia): string => `scene:${id}`;

const TILE_WIDTH = 84;
/** Le cadre de sa publication : 4:5 pour une publication, 9:16 pour une story ou un réel. */
const tileRatio = (postType: string): string => (postType === 'POST' ? '4 / 5' : '9 / 16');

/** « À la plage · Publication · 9 déc. » : le texte se coupe avant le genre et le jour. */
const titleOf = ({ postId, postType, postedAt, excerpt }: SceneSection, text: KernelText): { readonly excerpt: string; readonly facts: string; readonly whole: string } => {
  const kind = text.say(kindName({ kind: 'post', id: postId, type: postType }));
  const facts = `${kind} · ${new Date(postedAt).toLocaleDateString(text.language, { day: 'numeric', month: 'short' })}`;
  return { excerpt, facts, whole: excerpt === '' ? facts : `${excerpt} · ${facts}` };
};

type TileProps = { readonly media: SceneMedia; readonly name: string; readonly rank: number; readonly isComing: boolean; readonly onPress: () => void; readonly onKeep: (() => void) | null };

function SceneTile({ media, name, rank, isComing, onPress, onKeep }: TileProps) {
  const text = useKernelText();
  const press = useHoldOrTap<HTMLButtonElement>({ onTap: onPress, onHold: onKeep });
  const picture = pictureOf(media);
  const isVideo = media.mimeType.startsWith('video/');
  const isAttached = rank > 0;
  return (
    <button type="button" data-scene-media={media.id} aria-label={isAttached ? `${name}, ${text.say('kernel.web.space.attached', rank)}` : name} aria-pressed={isAttached} aria-busy={isComing} {...press} {...(onKeep === null ? {} : { 'aria-keyshortcuts': 'Shift+F10', 'aria-description': text.say('kernel.keep.action') })} className={`btn-press relative grid place-items-center overflow-hidden rounded-field ${FOCUS}`} style={{ width: TILE_WIDTH, aspectRatio: tileRatio(media.postType), ...CARD, ...INK_2, outlineColor: 'var(--accent)', WebkitTouchCallout: 'none' }}>
      {picture === null ? <GlyphSvg glyph={isVideo ? KERNEL_GLYPHS.videoCamera : GLYPHS.image} size={26} /> : <img src={picture} alt="" loading="lazy" draggable={false} className="size-full object-cover" />}
      {isVideo || media.durationMs !== undefined ? (
        <span className="absolute end-1 bottom-1 flex items-center gap-1 rounded-chip px-1.5 text-chip tabular-nums" style={{ backgroundColor: 'var(--color-scrim-strong)', color: 'var(--color-on-media)' }}>
          {isVideo ? <GlyphSvg glyph={GLYPHS.fillPlay} size={10} /> : null}
          {media.durationMs === undefined ? null : clockOf(media.durationMs)}
        </span>
      ) : null}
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

/** La publication entière part en carte : son adresse entre dans le message, un second toucher l'en retire. */
function CardButton({ url, title, message }: { readonly url: string; readonly title: string; readonly message: OwnMessage }) {
  const text = useKernelText();
  const isIn = holdsCard(message.text, url);
  const label = text.say('kernel.web.space.addLink');
  return (
    <button type="button" data-scene-card={url} title={label} aria-label={`${label}, ${title}`} aria-pressed={isIn} onClick={() => message.onText(toggleCard(message.text, url))} className={`btn-press grid size-11 shrink-0 place-items-center rounded-full ${FOCUS}`} style={{ ...INK_2, outlineColor: 'var(--accent)', outlineOffset: -4 }}>
      <span className="grid size-6 place-items-center rounded-full" style={isIn ? { backgroundColor: 'var(--accent)', color: 'var(--accent-ink, var(--color-ios-on-brand))' } : undefined}>
        <Glyph name={isIn ? 'check' : 'linkSimple'} size={isIn ? 14 : 20} />
      </span>
    </button>
  );
}

type RowProps = Pick<OwnPageProps, 'attached'> & {
  readonly section: SceneSection;
  readonly message: OwnMessage;
  readonly coming: readonly string[];
  readonly onPress: (media: SceneMedia) => void;
  readonly keepOf: (media: SceneMedia) => (() => void) | null;
};

/** Une publication : son titre, la carte qu'elle peut devenir, et ses médias sur une ligne qui défile. */
function SceneRow({ section, message, attached, coming, onPress, keepOf }: RowProps) {
  const text = useKernelText();
  const id = useId();
  const title = titleOf(section, text);
  const card = sceneCardOf(section, Date.now());
  const nameOf = ({ mediaIndex, mediaCount }: SceneMedia, index: number): string => {
    const count = mediaCount ?? section.media.length;
    return count > 1 ? `${title.whole}, ${text.say('kernel.web.space.position', (mediaIndex ?? index) + 1, count)}` : title.whole;
  };
  return (
    <div data-scene-section={section.key}>
      <div className="flex items-center gap-2" style={{ minHeight: 44 }}>
        <h3 id={id} className="flex min-w-0 flex-1 text-caption font-semibold" style={INK_2}>
          {title.excerpt === '' ? null : (
            <bdi className="truncate">{title.excerpt}</bdi>
          )}
          <span className="max-w-full shrink-0 truncate whitespace-pre">{title.excerpt === '' ? title.facts : ` · ${title.facts}`}</span>
        </h3>
        {card === null ? null : <CardButton url={card} title={title.whole} message={message} />}
      </div>
      <ul aria-labelledby={id} className="flex gap-1.5 overflow-x-auto" style={{ scrollbarWidth: 'thin', padding: 4, margin: -4 }}>
        {section.media.map((media, index) => (
          <li key={media.id} className="shrink-0">
            <SceneTile media={media} name={nameOf(media, index)} rank={attached.indexOf(keyOf(media)) + 1} isComing={coming.includes(keyOf(media))} onPress={() => onPress(media)} onKeep={keepOf(media)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

const sectionsOf = (listing: { readonly pages: readonly ScenesAnswer[] } | undefined): readonly SceneSection[] => sceneSectionsOf(scenesInOrder(listing?.pages ?? []));

/** Ce que la passerelle a lu de mes publications, et ce que la recherche en montre. */
function useScenes({ deps, kinds, typed }: Pick<OwnPageProps, 'deps'> & { readonly kinds: readonly SceneKind[]; readonly typed: string }) {
  const { language } = useKernelText();
  const term = useSearchTerm(typed);
  const family = kinds.join();
  const all = deps.client.getQueryData<InfiniteData<ScenesAnswer, SceneCursors>>(mediaLibraryQueryOptions(deps, kinds).queryKey);
  const listing = useInfiniteQuery({ ...mediaLibraryQueryOptions(deps, kinds, term), placeholderData: (previous, query) => (query?.queryKey[2] === family ? previous : all) }, deps.client);
  const answer = listing.data;
  const found = useMemo(() => sectionsOf(answer), [answer]);
  const already = useMemo(() => (all === undefined || all === answer ? found : sectionsOf(all)), [all, answer, found]);
  /* La recherche de CE texte a échoué : c'est son erreur qui se montre. */
  const isRefused = listing.isLoadingError && typed.trim() === term;
  const { shown, isSettled } = useMemo(() => searchScenes({ typed, answered: answer?.pages[0]?.term ?? '', found, already: isRefused ? [] : already }), [typed, answer, found, already, isRefused]);
  const loaded = useMemo(() => shown.flatMap(({ media }) => media), [shown]);
  const months = useMemo(() => sceneMonthsOf(shown, language), [shown, language]);
  return { listing, loaded, shown, months, isSettled, hasSearch: typed !== '' || searchIsOffered(already) };
}

type ScenesPageProps = OwnPageProps & { readonly kinds: readonly SceneKind[]; readonly message: OwnMessage; readonly canKeep: boolean; readonly onAbsent: () => void };

/** Mes stories, réels et publications, rangés par publication comme sur l'iPhone (`SceneSourceView`, #21489, #24418). */
export function ScenesPage({ kinds, message, canKeep, onAbsent, ...props }: ScenesPageProps) {
  const text = useKernelText();
  const { deps, attached } = props;
  const [typed, setTyped] = useState('');
  const { listing, loaded, shown, months, isSettled, hasSearch } = useScenes({ deps, kinds, typed });
  useEffect(() => {
    if (mediaLibraryAvailability.isAbsent()) onAbsent();
  }, [listing.data, onAbsent]);
  const { coming, hasFailed, join } = useJoining(props);
  const keepOf = (media: SceneMedia): (() => void) | null => {
    const link = canKeep && deps.kernel.keepsLinks() ? keepableOf(media, loaded) : null;
    return link === null ? null : () => void deps.kernel.keep({ link, title: media.excerpt || text.say(kindName(link)) });
  };
  return (
    <div className="grid grid-cols-1 content-start gap-3">
      {hasSearch ? <SearchField label={text.say('kernel.web.space.searchPosts')} value={typed} onChange={setTyped} /> : null}
      {hasFailed ? <JoinFailure /> : null}
      {shown.length > 0 ? (
        <div data-scene-list className="min-w-0" style={dateRailIsShown(months.length) ? { paddingInlineEnd: DATE_RAIL_ROOM } : undefined}>
          <DateRail months={months} label={text.say('kernel.web.space.byDate')} />
          <div className="grid grid-cols-1 gap-3">
            {shown.map((section) => (
              <SceneRow key={section.key} section={section} message={message} attached={attached} coming={coming} onPress={(media) => void join(media, keyOf(media))} keepOf={keepOf} />
            ))}
          </div>
        </div>
      ) : (
        <EmptyListing listing={listing} empty={typed.trim() === '' ? text.say('kernel.web.space.empty') : text.say('kernel.web.space.noPost', typed.trim())} problem="kernel.web.space.error" isSettled={isSettled} />
      )}
      {isSettled ? <ListingEnd listing={listing} problem="kernel.web.space.error" /> : null}
    </div>
  );
}
