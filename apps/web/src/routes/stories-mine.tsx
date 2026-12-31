import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useStore } from 'zustand';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { Glyph, GlyphSvg, type GlyphShape } from '@/components/glyph';
import { STORIES_MINE_GLYPHS } from '@/components/glyphs-stories-mine';
import { SaveProgressRing } from '@/components/story-save-ring';
import { LiveAnnouncement } from '@/components/live-announcement';
import { ViewerMenu } from '@/components/viewer-chrome-menu';
import { PublicationViewersSheetPortal } from '@/components/publication-viewers-sheet-lazy';
import { GLYPHS } from '@/components/glyphs';
import { GLYPH_SIZE } from '@/components/ui-chrome';
import { apiDeps } from '@/lib/api/deps';
import type { PostActionOutcome } from '@/lib/api/publication-actions';
import { deletePostAction, useStoryFeed, useStoryTray } from '@/lib/api/query';
import { sessionStore } from '@/lib/api/session';
import type { StoryTrayPost } from '@/lib/api/stories';
import { resolveViewer } from '@/lib/api/viewer';
import { translate } from '@/lib/i18n-catalog';
import { useFlip } from '@/lib/use-flip';
import { ExitPresence, useExitMotion } from '@/lib/view/exit-presence';
import { useLayerPresence } from '@/lib/view/layer-presence';
import { REORDER_FLIP_DURATION_MS, REORDER_FLIP_EASING } from '@/lib/view/list-reorder-flip';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import * as storySaveStore from '@/lib/stories/save-store';
import { myActiveStories, myStoryDateLabel, myStoryThumbnail, type MyStoryThumbnail } from '@/lib/view/my-stories';
import { openStorySendSheet } from '@/lib/view/open-story-send';
import { useCommentsSheetHost } from '@/lib/view/use-comments-sheet-host';
import { storySaveOffer } from '@/lib/view/use-story-owner-rail';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';
import { Link, href, navigate } from '@/routes/route-table';

import { StoriesCreateAction, StoriesHeader, StoriesLoadError, StoriesLoading } from './stories-parts';

const CommentsSheetPortal = lazy(() =>
  import('@/components/publication-comments-sheet-lazy').then((m) => ({ default: m.CommentsSheetPortal })),
);

/**
 * **« MES STORIES »** (#6149) — le listing que la pastille « moi » du rail
 * ouvre désormais, TOUJOURS, dès que j'ai publié au moins une story (miroir
 * `MyStoriesView.swift`, `ConversationListView.swift:1394-1397`). Voir la
 * spécification #6149 pour le tableau complet des équivalences iOS → web.
 *
 * **LE MÊME CACHE QUE LE RAIL** (`useStoryTray`, `STORY_TRAY_QUERY_KEY`) —
 * arriver ici depuis `/` ne déclenche AUCUNE requête et n'affiche AUCUN
 * squelette (cache-first, § Instant App Principles) : `myActiveStories` en
 * est une PROJECTION pure, jamais un second port réseau pour la même donnée.
 *
 * **SUPPRIMER EST LE MÊME GESTE QUE LE MENU « ⋯ » D'UNE CARTE DU FLUX**
 * (`deletePostAction`, `story-caches.ts`) : optimiste, et un refus RELIT
 * `STORIES_QUERY_PREFIX` — la story revient au listing exactement comme une
 * carte revient au Flux (écart assumé avec iOS, qui attend le serveur avant
 * de purger, `StoryViewModel.swift:470-481`).
 *
 * **LA CONFIRMATION SE FERME AU GESTE** (revue-correction #6149) : la rangée
 * quitte le listing ET la modale se retire dans le MÊME rendu — une modale
 * restée ouverte sur un bouton grisé jusqu'à la réponse réseau n'était pas un
 * geste optimiste, c'était une attente déguisée. Les suppressions ne se
 * sérialisent pas : `deletePost` réapplique son retrait à la confirmation,
 * une relecture concurrente ne ressuscite donc rien.
 *
 * **HORS LIGNE, « SUPPRIMER » S'ÉTEINT ET L'ÉCRAN LE DIT AVANT LE GESTE**
 * (D-83, § 0 de la spécification) : le retour en arrière d'un refus est une
 * RELECTURE, qu'aucun réseau ne pourrait servir — un retrait optimiste hors
 * ligne laisserait la rangée disparue sur une story restée en ligne.
 *
 * **SEUL L'ONGLET « PUBLIÉES » EST PORTÉ** — File / Brouillons / Archive
 * restent des issues compagnons (§ 1.2 de la spécification) : aucun `Picker`
 * n'est rendu tant qu'il n'y a qu'un seul corpus à montrer.
 */

function ThumbnailImage({ thumbnail }: { readonly thumbnail: MyStoryThumbnail }) {
  if (thumbnail.kind === 'placeholder') {
    return (
      <span
        aria-hidden="true"
        data-my-story-thumb-placeholder
        className="grid h-full w-full place-items-center"
        style={{ background: 'color-mix(in srgb, var(--color-ios-brand) 20%, transparent)' }}
      >
        <Glyph name="image" size={GLYPH_SIZE.xl} style={{ color: 'var(--color-ios-brand)' }} />
      </span>
    );
  }
  return (
    <img
      src={thumbnail.url}
      alt=""
      loading="lazy"
      decoding="async"
      className="h-full w-full object-cover"
      style={
        thumbnail.placeholder === undefined
          ? undefined
          : { backgroundImage: `url("${thumbnail.placeholder}")`, backgroundSize: 'cover' }
      }
    />
  );
}

/** Le chiffre seul, dès qu'il dépasse 0 (`MyStoryActionBar.swift:63`) ; le nom accessible porte le mot. */
function BandCounter({
  probe,
  glyph,
  label,
  count = 0,
  onPress,
}: {
  readonly probe: Readonly<Record<string, string>>;
  readonly glyph: GlyphShape;
  readonly label: string;
  readonly count?: number | undefined;
  readonly onPress: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onPress}
      aria-label={count > 0 ? `${label}, ${count}` : label}
      {...probe}
      className="btn-press-fade flex items-center justify-center gap-1 rounded-chip focus-visible:outline-2"
      style={{ minWidth: 44, minHeight: 44, color: 'var(--color-ios-ink-2)', outlineColor: 'var(--color-ios-brand)' }}
    >
      <GlyphSvg glyph={glyph} size={GLYPH_SIZE.lg} />
      {count > 0 ? <span className="text-check">{count}</span> : null}
    </button>
  );
}

/**
 * **LA CARTE D'iOS** (`MyStoryCard.swift`, `MyStoryCardPresentation.swift`) —
 * la vignette est la seule porte vers la story ; Modifier et Supprimer vivent
 * derrière le « … » posé sur elle ; la bande ne porte que des compteurs, un
 * compteur nul ou non servi n'étant jamais dessiné (le plateau ne sert que
 * les vues).
 */
export function MyStoryCard({
  story,
  language,
  now,
  onOpenViews,
  onOpenComments,
  onSend,
  onSave,
  onRequestDelete,
  deleteDisabled,
  reactionCount,
  commentCount,
  order = null,
}: {
  readonly story: StoryTrayPost;
  /** L'ordre de la grille : la carte glisse vers sa nouvelle place quand il change (#18335). */
  readonly order?: string | null;
  /** Les comptes de la story, lus du flux (`useStoryFeed`) : le plateau ne sert que les vues. */
  readonly reactionCount?: number | undefined;
  readonly commentCount?: number | undefined;
  readonly language: InterfaceLanguage;
  readonly now: Date;
  readonly onOpenViews: (postId: string) => void;
  readonly onOpenComments?: ((postId: string) => void) | undefined;
  readonly onSend?: ((story: StoryTrayPost) => void) | undefined;
  readonly onSave?: (() => void) | undefined;
  readonly onRequestDelete: (postId: string) => void;
  readonly deleteDisabled: boolean;
}) {
  const card = useRef<HTMLLIElement | null>(null);
  const leaving = useExitMotion(card, 'lift');
  useFlip(card, { key: leaving ? null : order, duration: REORDER_FLIP_DURATION_MS, easing: REORDER_FLIP_EASING });
  const saving = useSyncExternalStore(storySaveStore.subscribe, () => storySaveStore.getState(story.id), () => null);
  const cancelSave = useCallback(() => storySaveStore.cancel(story.id), [story.id]);
  const thumbnail = myStoryThumbnail(story.media);
  const dateLabel = myStoryDateLabel(new Date(story.createdAt), now, language);
  const viewCount = story.viewCount ?? 0;
  const viewsLabel =
    viewCount > 0
      ? translate(language, viewCount === 1 ? 'story.views.count.one' : 'story.views.count.other', { count: String(viewCount) })
      : translate(language, 'story.action.views');

  /* LA CARTE EST UNE SURFACE, ET TOUT Y VIT (`MyStoryCard.swift:75-100`) :
     `VStack { vignette, bande, date }` sous UN rectangle arrondi rempli qui
     rogne la vignette — jamais une vignette arrondie seule, avec une bande et
     une date posées à côté, sur le fond de la page. */
  return (
    <li ref={card} data-my-story={story.id} className="flex flex-col rounded-card" style={{ backgroundColor: 'var(--color-ios-card)' }}>
      <div className="relative">
        <Link
          to="story"
          params={{ post: story.id }}
          search={{ scope: 'mine' }}
          aria-label={translate(language, 'storiesMine.action.openDated', { date: dateLabel })}
          data-my-story-open
          className="btn-press block overflow-hidden rounded-t-card focus-visible:outline-2 focus-visible:-outline-offset-2"
          style={{ aspectRatio: '9 / 16', outlineColor: 'var(--color-ios-brand)' }}
        >
          <ThumbnailImage thumbnail={thumbnail} />
        </Link>
        {saving === null ? null : (
          <div data-my-story-saving className="pointer-events-none absolute inset-0 grid place-items-center" style={{ colorScheme: 'dark', color: 'var(--color-on-media)' }}>
            <div className="pointer-events-auto">
              <SaveProgressRing job={saving} onCancel={cancelSave} language={language} />
            </div>
          </div>
        )}
        <div data-my-story-menu className="absolute end-1 top-1" style={{ colorScheme: 'dark', color: 'var(--color-on-media)' }}>
          <ViewerMenu
            label={translate(language, 'feed.post.more_options')}
            items={[
              {
                key: 'share',
                label: translate(language, 'story.action.forward'),
                glyph: <GlyphSvg glyph={STORIES_MINE_GLYPHS.paperPlaneTilt} size={18} />,
                onSelect: onSend === undefined ? undefined : () => onSend(story),
              },
              {
                key: 'save',
                label: translate(language, 'story.action.save'),
                glyph: <GlyphSvg glyph={GLYPHS.downloadSimple} size={18} />,
                onSelect: onSave,
              },
              {
                key: 'edit',
                label: translate(language, 'storiesMine.action.edit'),
                glyph: <GlyphSvg glyph={STORIES_MINE_GLYPHS.pencilSimple} size={18} />,
                onSelect: () => navigate(href('postEdit', { post: story.id })),
              },
              {
                key: 'delete',
                label: translate(language, 'storiesMine.action.delete'),
                glyph: <GlyphSvg glyph={STORIES_MINE_GLYPHS.trash} size={18} />,
                onSelect: deleteDisabled ? undefined : () => onRequestDelete(story.id),
                destructive: true,
              },
            ]}
          />
        </div>
      </div>

      <div className="flex items-center gap-1 px-1" data-my-story-actions>
        <button
          type="button"
          onClick={() => onOpenViews(story.id)}
          aria-label={viewsLabel}
          data-my-story-views
          className="btn-press-fade flex items-center justify-center gap-1 rounded-chip focus-visible:outline-2"
          style={{ minWidth: 44, minHeight: 44, color: 'var(--color-ios-ink-2)', outlineColor: 'var(--color-ios-brand)' }}
        >
          <Glyph name="eye" size={GLYPH_SIZE.lg} />
          {viewCount > 0 ? <span className="text-check">{viewCount}</span> : null}
        </button>
        <BandCounter
          probe={{ 'data-my-story-reactions': '' }}
          glyph={STORIES_MINE_GLYPHS.heart}
          label={translate(language, 'media.reactions.badge.a11y')}
          count={reactionCount}
          onPress={() => onOpenViews(story.id)}
        />
        {onOpenComments === undefined ? null : (
          <BandCounter
            probe={{ 'data-my-story-comments': '' }}
            glyph={STORIES_MINE_GLYPHS.chatCircle}
            label={translate(language, 'story.action.comments')}
            count={commentCount}
            onPress={() => onOpenComments(story.id)}
          />
        )}
      </div>

      <span data-my-story-date className="truncate px-2 pb-2 text-check" style={{ color: 'var(--color-ios-ink-2)' }}>
        {dateLabel}
      </span>
    </li>
  );
}

export type StoryBandCounts = { readonly reactionCount?: number | undefined; readonly commentCount?: number | undefined };

export function MyStoriesEmpty({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <div className="grid flex-1 content-center justify-items-center gap-3 px-6 py-12 text-center" data-my-stories-empty>
      <p className="text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
        {translate(language, 'storiesMine.empty.title')}
      </p>
    </div>
  );
}

export function MyStoriesList({
  stories,
  language,
  now,
  onOpenViews,
  onOpenComments,
  onSend,
  saveOf,
  countsOf,
  onRequestDelete,
  deleteDisabled,
}: {
  readonly stories: readonly StoryTrayPost[];
  readonly countsOf?: ((postId: string) => StoryBandCounts) | undefined;
  readonly language: InterfaceLanguage;
  readonly now: Date;
  readonly onOpenViews: (postId: string) => void;
  readonly onOpenComments?: ((postId: string) => void) | undefined;
  readonly onSend?: ((story: StoryTrayPost) => void) | undefined;
  readonly saveOf?: ((postId: string) => (() => void) | undefined) | undefined;
  readonly onRequestDelete: (postId: string) => void;
  readonly deleteDisabled: boolean;
}) {
  const order = stories.map((story) => story.id).join('\n');
  return (
    <ul
      className="relative grid gap-3 py-2 pb-6"
      style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}
      data-my-stories-list
    >
      <ExitPresence scope="my-stories">
        {stories.map((story) => (
          <MyStoryCard
            key={story.id}
            order={order}
            story={story}
            language={language}
            now={now}
            onOpenViews={onOpenViews}
            onOpenComments={onOpenComments}
            onSend={onSend}
            onSave={saveOf?.(story.id)}
            {...countsOf?.(story.id)}
            onRequestDelete={onRequestDelete}
            deleteDisabled={deleteDisabled}
          />
        ))}
      </ExitPresence>
    </ul>
  );
}

/** Le geste de suppression, injectable pour que le témoin de rendu fasse
 * répondre la passerelle comme il l'entend (refus, attente) sans toucher au
 * client de requêtes global. Par défaut : le MÊME geste que le menu « ⋯ »
 * d'une carte du Flux. */
export type RemoveStory = (postId: string) => Promise<PostActionOutcome>;

export function StoriesMineView({ remove = deletePostAction }: { readonly remove?: RemoveStory }) {
  const language = currentInterfaceLanguage();
  const session = useStore(sessionStore, (s) => s.session);
  const viewer = useMemo(() => resolveViewer({ source: apiDeps.source, session }), [session]);
  const online = useOnline();
  const viewsHost = useCommentsSheetHost(undefined);
  const commentsHost = useCommentsSheetHost(undefined);
  const send = useCallback((story: StoryTrayPost) => void openStorySendSheet(story), []);
  const { text: announcement, tone, announce } = useLiveAnnouncer();
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [focusTitleTick, setFocusTitleTick] = useState(0);

  /* UNE SEULE LECTURE (#26655) — le corpus complet porte tout ce que l'écran montre. Le plateau déjà en cache se peint en
     attendant s'il est plus récent (une story tout juste publiée), sans se relire. */
  const feed = useStoryFeed();
  const tray = useStoryTray({ enabled: false });
  const feedLeads = feed.isFetchedAfterMount || feed.dataUpdatedAt >= tray.dataUpdatedAt;
  const stories: readonly StoryTrayPost[] | undefined = feedLeads ? (feed.data ?? tray.data) : (tray.data ?? feed.data);
  const saveOf = useCallback(
    (postId: string) =>
      storySaveOffer({ story: feed.data?.find((post) => post.id === postId), online, announce, language }),
    [feed.data, online, announce, language],
  );

  const countsOf = useCallback(
    (postId: string): StoryBandCounts => {
      const post = feed.data?.find((entry) => entry.id === postId);
      return { reactionCount: post?.reactionCount ?? undefined, commentCount: post?.commentCount ?? undefined };
    },
    [feed.data],
  );

  const mine = useMemo(
    () => myActiveStories({ stories: stories ?? [], viewerId: viewer.id ?? undefined, now: Date.now() }),
    [stories, viewer.id],
  );

  /* LE FOCUS NE TOMBE PAS SUR `<body>` : le bouton qui avait ouvert la
     confirmation vient de quitter l'écran avec sa rangée — le dialogue
     n'a plus où le rendre. Le titre le reçoit, APRÈS le rendu qui retire la
     modale (un effet, jamais dans le gestionnaire : la fermeture du dialogue
     rendrait sinon le focus à un nœud détaché, par-dessus). */
  useEffect(() => {
    if (focusTitleTick > 0) titleRef.current?.focus();
  }, [focusTitleTick]);

  const requestDelete = useCallback((postId: string) => setPendingDeleteId(postId), []);
  const cancelDelete = useCallback(() => setPendingDeleteId(null), []);
  const confirmDelete = useCallback(() => {
    const postId = pendingDeleteId;
    setPendingDeleteId(null);
    if (postId === null || !online) return;
    setFocusTitleTick((tick) => tick + 1);
    void remove(postId).then((result) => {
      announce(
        translate(language, result === 'done' ? 'storiesMine.delete.success' : 'storiesMine.delete.failure'),
        result === 'done' ? 'neutral' : 'error',
      );
    });
  }, [pendingDeleteId, online, remove, announce, language]);

  /* La dernière carte supprimée sort AVANT que l'état vide paraisse (#18335). */
  const list = useLayerPresence(mine.length === 0 ? null : true, REORDER_FLIP_DURATION_MS);
  const chargement = stories === undefined && !feed.isError;
  const openViewCount = mine.find((story) => story.id === viewsHost.postId)?.viewCount ?? null;

  return (
    <main className="relative flex h-dvh flex-col overflow-hidden pt-safe">
      <StoriesHeader
        language={language}
        title={translate(language, 'storiesMine.title')}
        titleRef={titleRef}
        action={<StoriesCreateAction language={language} mine />}
      />

      {online ? null : (
        <p role="status" data-my-stories-offline className="px-4 pb-2 text-check" style={{ color: 'var(--color-ios-ink-2)' }}>
          {translate(language, 'storiesMine.offline')}
        </p>
      )}

      <div className="scrollbar-none flex-1 overflow-y-auto px-4 pb-safe">
        {chargement ? (
          <StoriesLoading language={language} />
        ) : feed.isError && stories === undefined ? (
          <StoriesLoadError language={language} onRetry={() => void feed.refetch()} retrying={feed.isFetching} />
        ) : list.value === null ? (
          <MyStoriesEmpty language={language} />
        ) : (
          <MyStoriesList
            stories={mine}
            language={language}
            now={new Date()}
            onOpenViews={viewsHost.open}
            onOpenComments={commentsHost.open}
            onSend={send}
            saveOf={saveOf}
            countsOf={countsOf}
            onRequestDelete={requestDelete}
            deleteDisabled={!online}
          />
        )}
      </div>

      {pendingDeleteId === null ? null : (
        <ConfirmDialog
          name="my-story-delete"
          title={translate(language, 'storiesMine.delete.title')}
          body={translate(language, 'storiesMine.delete.body')}
          cancelLabel={translate(language, 'common.cancel')}
          confirmLabel={translate(language, 'storiesMine.action.delete')}
          tone="destructive"
          onConfirm={confirmDelete}
          onCancel={cancelDelete}
        />
      )}

      <LiveAnnouncement text={announcement} tone={tone} marker="myStories" />

      <PublicationViewersSheetPortal host={viewsHost} viewCount={openViewCount} />
      {commentsHost.postId === null ? null : (
        <Suspense fallback={null}>
          <CommentsSheetPortal host={commentsHost} />
        </Suspense>
      )}
    </main>
  );
}

export default function StoriesMineScreen() {
  return <StoriesMineView />;
}
