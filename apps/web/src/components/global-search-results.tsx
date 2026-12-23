import { colorForName } from '@meeshy/shared/utils/conversation-colors';

import { Avatar } from '@/components/avatar';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { CALLS_GLYPHS } from '@/components/glyphs-calls';
import { GLOBAL_SEARCH_GLYPHS } from '@/components/glyphs-global-search';
import { MeeshySkeleton } from '@/components/kit/meeshy-skeleton';
import { MeeshyStateBlock } from '@/components/kit/meeshy-state-block';
import { RingedAvatar } from '@/components/peer-avatar';
import type { PersonSummary } from '@/lib/api/friend-requests';
import { postSearchTarget } from '@/lib/api/global-search';
import type { FeedPost } from '@/lib/api/feed-pages';
import { attachmentSrc } from '@/lib/api/media-url';
import { resolveFeedText } from '@/lib/feed/text';
import { useRingDesign } from '@/lib/profile-decor/author-ring';
import { translate } from '@/lib/i18n-catalog';
import { globalSearchText, type GlobalSearchCatalogKey } from '@/lib/i18n-global-search-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { shortRelativeTime } from '@/lib/relative-time';
import { compactCount } from '@/lib/view/compact-count';
import { initialsOf } from '@/lib/view/conversation';
import type { CommunitySearchResult, SearchState } from '@/lib/view/global-search-state';
import type { MessageSearchRowModel } from '@/lib/view/message-search-row';
import { BLUR_RADIUS_PX, surrogateOf } from '@/lib/reading-mode/protection';
import { THREAD_ANCHOR_PARAM } from '@/lib/view/thread-anchor';
import { snippetOf } from '@/lib/view/thread-search';
import { Link } from '@/routes/route-table';

/**
 * **LES RÉSULTATS DE LA RECHERCHE GÉNÉRALE** (#14619, #14620) — des listes
 * PRÉSENTATIONNELLES (messages, posts, personnes, communautés — #25788) et
 * l'état qui les entoure.
 * Elles ne lisent ni le réseau ni le cache : la section de la liste
 * (`list-message-search.tsx`) et l'écran `/search` les alimentent, et un
 * témoin les rend sans harnais.
 *
 * Un résultat est un LIEN, jamais un bouton qui navigue : un message ouvre son
 * fil SUR lui (`?message=`, comme les messages favoris), un post ouvre
 * `/post`, un réel `/reel`, une story `/story`, une personne son profil, une
 * communauté son détail.
 */

const text = (language: InterfaceLanguage, key: GlobalSearchCatalogKey) => globalSearchText(language, key);

const POST_TYPE_KEY: Readonly<Record<string, GlobalSearchCatalogKey>> = { POST: 'type.post', REEL: 'type.reel', STORY: 'type.story' };

const POST_TYPE_GLYPH = { POST: GLOBAL_SEARCH_GLYPHS.pencilSimple, REEL: GLOBAL_SEARCH_GLYPHS.playCircle, STORY: GLOBAL_SEARCH_GLYPHS.camera } as const;

const postTypeGlyph = (type: string) => (type === 'REEL' || type === 'STORY' ? POST_TYPE_GLYPH[type] : POST_TYPE_GLYPH.POST);

const ROW_PRESS_LINK = 'btn-press flex min-w-0 gap-3 rounded-[12px] px-4 py-2.5 text-start focus-visible:outline-2 focus-visible:outline-offset-2';

function SearchExcerpt({ text: excerpt, query }: { readonly text: string; readonly query: string }) {
  if (query.trim() === '') return <>{excerpt}</>;
  const snippet = snippetOf(excerpt, query.trim());
  return (
    <>
      {snippet.before}
      {snippet.match === '' ? null : (
        <mark className="rounded-sm px-0.5 font-semibold" style={{ backgroundColor: 'color-mix(in srgb, var(--accent, var(--color-ios-brand)) 22%, transparent)', color: 'inherit' }}>
          {snippet.match}
        </mark>
      )}
      {snippet.after}
    </>
  );
}

export function SearchStatus({
  language,
  state,
  isEmpty,
  emptyKey,
  onRetry,
}: {
  readonly language: InterfaceLanguage;
  readonly state: SearchState;
  readonly isEmpty: boolean;
  readonly emptyKey: GlobalSearchCatalogKey;
  readonly onRetry: () => void;
}) {
  if (state === 'idle') return null;
  if (state === 'loading' && isEmpty) {
    return (
      <p data-search-state="loading" aria-busy="true" className="px-4 py-3 text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
        {text(language, 'search.loading')}
      </p>
    );
  }
  if (state === 'error' || state === 'offline') {
    return (
      <div data-search-state={state} role="alert" className="flex items-center gap-3 px-4 py-3">
        <span style={{ color: 'var(--color-error)' }}>
          <Glyph name="warningCircle" size={18} />
        </span>
        <p className="min-w-0 flex-1 text-caption" style={{ color: 'var(--color-ios-ink)' }}>
          {text(language, state === 'offline' ? 'search.offline' : 'search.error')}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="btn-press grid min-h-11 place-items-center rounded-chip px-4 text-caption font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
        >
          {text(language, 'search.retry')}
        </button>
      </div>
    );
  }
  if (state === 'ready' && isEmpty) {
    return (
      <p data-search-state="empty" className="px-4 py-3 text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
        {text(language, emptyKey)}
      </p>
    );
  }
  return null;
}

export function LoadMore({ language, busy, onMore }: { readonly language: InterfaceLanguage; readonly busy: boolean; readonly onMore: () => void }) {
  return (
    <button
      type="button"
      data-search-more
      onClick={onMore}
      disabled={busy}
      className="btn-press mx-auto grid min-h-11 place-items-center rounded-chip px-5 text-caption font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
    >
      {text(language, busy ? 'search.loading' : 'search.loadMore')}
    </button>
  );
}

/**
 * #16957 — LE VOILE D'UN RÉSULTAT FLOUTÉ : le substitut dérivé de la seule
 * LONGUEUR (`surrogateOf`, le même que la bulle voilée du fil), flouté ; le
 * vrai texte n'entre jamais dans le DOM. Le lecteur d'écran entend l'étiquette.
 */
function VeiledExcerpt({ length, label }: { readonly length: number; readonly label: string }) {
  return (
    <span data-search-veiled role="img" aria-label={label}>
      <span aria-hidden="true" style={{ filter: `blur(${BLUR_RADIUS_PX / 3}px)`, userSelect: 'none' }}>
        {surrogateOf(length)}
      </span>
    </span>
  );
}

export function MessageSearchRow({ model, language, query = '' }: { readonly model: MessageSearchRowModel; readonly language: InterfaceLanguage; readonly query?: string }) {
  return (
    <li data-search-message={model.messageId}>
      <Link
        to="thread"
        params={{ conversation: model.conversationId }}
        search={{ [THREAD_ANCHOR_PARAM]: model.messageId }}
        className={ROW_PRESS_LINK}
        style={{ color: 'var(--color-ios-ink)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <span aria-hidden="true" className="w-[3px] shrink-0 self-stretch rounded-full" style={{ backgroundColor: model.accent }} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-caption font-semibold">{model.conversationName}</span>
            <time dateTime={model.sentAt} className="shrink-0 text-mini" style={{ color: 'var(--color-ios-ink-2)' }}>
              {model.dateLabel}
            </time>
          </span>
          <span className="line-clamp-2 text-body">
            {model.author === null ? null : <span className="font-medium">{model.author} · </span>}
            {model.mediaGlyph === null ? null : (
              <span data-search-media={model.mediaGlyph} aria-hidden="true" className="me-1 inline-flex align-[-2px]" style={{ color: 'var(--color-ios-ink-2)' }}>
                {model.mediaGlyph === 'videoCamera' ? <GlyphSvg glyph={CALLS_GLYPHS.videoCamera} size={14} /> : <Glyph name={model.mediaGlyph} size={14} />}
              </span>
            )}
            {model.veiled ? <VeiledExcerpt length={model.veilLength} label={text(language, 'message.blurred')} /> : <SearchExcerpt text={model.excerpt} query={query} />}
          </span>
          {model.translated ? (
            <span data-search-translated className="flex items-center text-mini" style={{ color: 'var(--color-ios-ink-2)' }}>
              <Glyph name="translate" size={12} />
              <span className="sr-only">{text(language, 'translated')}</span>
            </span>
          ) : null}
        </span>
      </Link>
    </li>
  );
}

export function PostSearchRow({
  post,
  language,
  preferredLanguages,
  query = '',
  now,
}: {
  readonly post: FeedPost;
  readonly language: InterfaceLanguage;
  readonly preferredLanguages: readonly string[];
  readonly query?: string;
  readonly now: Date;
}) {
  const target = postSearchTarget(post);
  const served = resolveFeedText({ preferredLanguages, originalLanguage: post.originalLanguage, translations: post.translations, content: post.content ?? '' });
  const author = post.author?.displayName || post.author?.username || '';
  const avatar = post.author?.avatar ?? null;
  const first = post.media?.[0];
  const thumbnail = first === undefined ? null : (first.thumbnailUrl ?? (first.mimeType?.startsWith('image/') ? first.fileUrl : null));
  const createdAt = new Date(post.createdAt);
  return (
    <li data-search-post={post.id} data-search-post-type={post.type}>
      <Link to={target.to} params={target.params} className={ROW_PRESS_LINK} style={{ color: 'var(--color-ios-ink)', outlineColor: 'var(--color-ios-brand)' }}>
        <RingedAvatar initials={initialsOf(author)} color={colorForName(author)} size={40} name={author} {...(avatar === null ? {} : { src: avatar })} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-baseline gap-2">
            <span data-search-post-author className="min-w-0 flex-1 truncate text-caption font-semibold">
              {author}
            </span>
            <time dateTime={createdAt.toISOString()} className="shrink-0 text-mini" style={{ color: 'var(--color-ios-ink-2)' }}>
              {shortRelativeTime(createdAt, now, language)}
            </time>
          </span>
          <span data-search-post-kind className="flex items-center gap-1 text-mini font-semibold" style={{ color: 'var(--color-ios-brand)' }}>
            <GlyphSvg glyph={postTypeGlyph(post.type)} size={12} />
            {text(language, POST_TYPE_KEY[post.type] ?? 'type.post')}
          </span>
          {served.text.trim() === '' ? null : (
            <span className="line-clamp-2 text-body">
              <SearchExcerpt text={served.text} query={query} />
            </span>
          )}
        </span>
        {thumbnail === null ? null : (
          <img src={attachmentSrc(thumbnail)} alt="" loading="lazy" decoding="async" className="size-[52px] shrink-0 rounded-lg object-cover" />
        )}
      </Link>
    </li>
  );
}

export function PersonSearchRow({ person }: { readonly person: PersonSummary }) {
  const name = person.displayName || person.username;
  const ring = useRingDesign(person.ring ?? null);
  return (
    <li data-search-person={person.id}>
      <Link
        to="userProfile"
        params={{ username: person.username }}
        className={`${ROW_PRESS_LINK} items-center`}
        style={{ color: 'var(--color-ios-ink)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <Avatar initials={initialsOf(name)} color={colorForName(name)} size={40} name={name} {...(person.avatar === null ? {} : { src: person.avatar })} {...(ring === null ? {} : { ring })} />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-body font-semibold">{name}</span>
          <span className="truncate text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
            @{person.username}
          </span>
        </span>
      </Link>
    </li>
  );
}

const membersText = (language: InterfaceLanguage, count: number): string =>
  translate(language, count === 1 ? 'community.members.one' : 'community.members.other', { count: compactCount(count, language) });

/** #25788 — miroir `communityResultRow` (iOS) : avatar, nom, cadenas d'une privée, membres. */
export function CommunitySearchRow({ result, language }: { readonly result: CommunitySearchResult; readonly language: InterfaceLanguage }) {
  const members = membersText(language, result.memberCount);
  const label = [result.name, ...(result.isPrivate ? [translate(language, 'community.privacy.private')] : []), members].join(', ');
  return (
    <li>
      <Link
        to="community"
        params={{ community: result.id }}
        data-search-community={result.id}
        aria-label={label}
        className={`${ROW_PRESS_LINK} min-h-11 items-center`}
        style={{ color: 'var(--color-ios-ink)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <Avatar initials={initialsOf(result.name)} color={colorForName(result.name)} size={40} name={result.name} {...(result.avatar === null ? {} : { src: result.avatar })} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-1">
            <span className="truncate text-body font-semibold">{result.name}</span>
            {result.isPrivate ? (
              <span aria-hidden="true" className="shrink-0" style={{ color: 'var(--color-ios-ink-2)' }}>
                <Glyph name="lock" size={12} />
              </span>
            ) : null}
          </span>
          <span className="truncate text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
            {members}
          </span>
        </span>
      </Link>
    </li>
  );
}

function CommunitySkeletonRows({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <div data-search-state="loading" aria-busy="true" aria-label={text(language, 'search.loading')} className="grid gap-0.5">
      {[0, 1, 2].map((index) => (
        <span key={index} className="flex min-h-11 items-center gap-3 px-4 py-2.5">
          <MeeshySkeleton shape={{ kind: 'circle', diameter: 40 }} />
          <span className="grid min-w-0 flex-1 gap-1.5">
            <MeeshySkeleton shape={{ kind: 'line', widthRatio: 0.55, height: 14 }} />
            <MeeshySkeleton shape={{ kind: 'line', widthRatio: 0.3, height: 11 }} />
          </span>
        </span>
      ))}
    </div>
  );
}

/**
 * #25788 — les états de l'onglet Communautés : rien à montrer ⇒ squelettes,
 * puis le bloc d'état du kit (vide, échec, hors ligne). Quand mes communautés
 * restent affichées, une panne se dit en bandeau sous elles, sans les effacer.
 */
export function CommunitySearchStatus({
  language,
  state,
  isEmpty,
  onRetry,
}: {
  readonly language: InterfaceLanguage;
  readonly state: SearchState;
  readonly isEmpty: boolean;
  readonly onRetry: () => void;
}) {
  if (!isEmpty || state === 'idle') return <SearchStatus language={language} state={state} isEmpty={isEmpty} emptyKey="communities.empty" onRetry={onRetry} />;
  if (state === 'loading') return <CommunitySkeletonRows language={language} />;
  if (state === 'ready') {
    return (
      <div data-search-state="empty" className="px-4 py-3">
        <MeeshyStateBlock kind="empty" size="compact" title={text(language, 'communities.empty')} />
      </div>
    );
  }
  return (
    <div data-search-state={state} className="px-4 py-6">
      <MeeshyStateBlock
        kind={state}
        title={text(language, state === 'offline' ? 'search.offline' : 'search.error')}
        primary={{ title: text(language, 'search.retry'), perform: onRetry }}
      />
    </div>
  );
}
