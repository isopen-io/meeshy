import { useState } from 'react';

import { AdminBadge, AdminInterpretedBadge, AdminLanguageBadge } from '@/components/admin/badges';
import { AdminEntityIdentity } from '@/components/admin/entity-chip';
import { AdminEntityList, type AdminColumn } from '@/components/admin/entity-list';
import { AdminFilterChips, AdminListToolbar } from '@/components/admin/list-toolbar';
import { AdminMomentText } from '@/components/admin/meta';
import { AdminPageHeader } from '@/components/admin/page-header';
import { AdminAnnouncement } from '@/components/admin/announcement';
import { AdminButton } from '@/components/admin/button';
import { AdminSectionScreen } from '@/components/admin/section-screen';
import { AdminInlineNotice, AdminOfflineNotice } from '@/components/admin/states';
import { AdminDetailSheet } from '@/components/admin/detail-sheet';
import { AdminGlyph } from '@/components/admin/admin-glyph';
import { BRAND, EDGE, INK2, SURFACE } from '@/components/admin/tone';
import { interpretPostState, interpretPostType, interpretPostVisibility } from '@/lib/admin/interpret/enums';
import { personLabel } from '@/lib/admin/interpret/labels';
import { formatCount } from '@/lib/admin/interpret/numbers';
import { adminMomentOf } from '@/lib/admin/interpret/time';
import { personRef } from '@/lib/admin/post-entities';
import { periodOf, POST_LIST_SPEC, POST_PERIODS, POST_TABS, POST_VISIBILITIES, postTabOf, postTypeOfTab } from '@/lib/admin/post-list';
import { postExcerptOf } from '@/lib/admin/post-phrases';
import { applyGestureToRows } from '@/lib/admin/post-gestures';
import { postStateOf } from '@/lib/admin/post-state';
import { ADMIN_POST_STATES } from '@meeshy/shared/types/admin-publication-states';
import { useAdminList } from '@/lib/admin/use-admin-list';
import { useAdminReach } from '@/lib/admin/use-admin-reach';
import type { AdminDeps } from '@/lib/api/admin';
import { adminPostsQueryKey, loadAdminPosts, type AdminPostRow } from '@/lib/api/admin-posts';
import { apiDeps } from '@/lib/api/deps';
import { attachmentSrc } from '@/lib/api/media-url';
import { currentAdminLanguage, suspendForAdminInterfaceCatalog, translateAdmin, type AdminLanguage } from '@/lib/i18n-admin-catalog';
import { useSearch } from '@/lib/router';
import type { AdminPage } from '@/lib/api/admin-page';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';

import { AdminPostGestureMenu } from './admin-post-gestures';
import { AdminPostPreview } from './admin-post-preview';
import { AdminPostsStatsBand } from './admin-posts-stats';

/**
 * **LES PUBLICATIONS** (#8876) — `/admin/posts` · `/adm/posts` : publications,
 * stories, reels et statuts d'un seul tenant.
 *
 * Un bandeau de chiffres (période, retirées, répartition par type, auteurs les
 * plus actifs, tendances), des onglets de type, puis la liste : auteur nommé,
 * extrait, type, visibilité, réactions, commentaires, vues, état (publiée,
 * retirée, expirée), date. Recherche dans le texte, filtres de visibilité, de
 * retrait, d'épinglage et de période, filtre par auteur (depuis la fiche d'une
 * publication) — tout est dans l'adresse. Aucun tri : la passerelle n'en sert pas.
 *
 * **Une audience restreinte (`PRIVATE`, `ONLY`, `EXCEPT`) ne se lit pas ici** : la
 * liste dit « Contenu à audience restreinte » ; le texte n'est lisible que dans
 * la fiche, pour qui modère.
 *
 * Gardée par `canModerateContent`.
 */
type SortKey = (typeof POST_LIST_SPEC.sortKeys)[number];
type FilterKey = keyof typeof POST_LIST_SPEC.filters;

/**
 * L'EXTRAIT D'UNE LIGNE — sa vignette (le premier média qui en a une ; jamais pour
 * une audience restreinte, le décodeur ne la garde pas), son texte, et ce que la
 * passerelle sert à côté (audit 2026-10-04) : la langue d'origine NOMMÉE,
 * « Modifiée », « Épinglée ».
 */
function ExcerptCell({ row, language }: { readonly row: AdminPostRow; readonly language: AdminLanguage }) {
  const excerpt = postExcerptOf(row, language);
  return (
    <span className="flex max-w-md items-start gap-3">
      {row.thumbnailUrl === null ? null : (
        <img
          data-admin-post-thumbnail
          src={attachmentSrc(row.thumbnailUrl)}
          alt=""
          loading="lazy"
          decoding="async"
          className="block size-11 shrink-0 rounded-chip object-cover"
          style={{ border: `1px solid ${EDGE}`, backgroundColor: SURFACE }}
        />
      )}
      <span className="grid min-w-0 gap-1">
        <span className={`break-words${excerpt.kind === 'restricted' || excerpt.kind === 'none' ? ' italic' : ''}`} style={excerpt.kind === 'text' ? undefined : { color: INK2 }}>
          {excerpt.text}
        </span>
        <span className="flex flex-wrap gap-1">
          {row.originalLanguage === null ? null : <AdminLanguageBadge language={language} code={row.originalLanguage} />}
          {row.isEdited ? <AdminBadge tone="neutral">{translateAdmin(language, 'admin.posts.edited')}</AdminBadge> : null}
          {row.isPinned ? <AdminBadge tone="brand">{translateAdmin(language, 'admin.posts.pinned')}</AdminBadge> : null}
        </span>
      </span>
    </span>
  );
}

export function AdminPostsPanel({
  language,
  deps = apiDeps,
  now = new Date(),
}: {
  readonly language: AdminLanguage;
  readonly deps?: AdminDeps;
  readonly now?: Date;
}) {
  const reach = useAdminReach();
  const announcer = useLiveAnnouncer();
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [statsOpen, setStatsOpen] = useState(false);
  const [search, setSearch] = useSearch();
  const list = useAdminList<AdminPostRow, SortKey, FilterKey, 'authorId'>({
    spec: POST_LIST_SPEC,
    queryKey: adminPostsQueryKey,
    load: (state, signal) => loadAdminPosts({ ...deps, state, signal }),
    enabled: reach.opens('posts'),
  });

  const all = { value: '', label: translateAdmin(language, 'admin.list.all') };
  const listKey = adminPostsQueryKey(list.address);
  const total = list.query.data?.total;
  const periodFilter = periodOf(list.state.filters.period);
  const authorId = list.state.ids.authorId;
  const authorRow = authorId === undefined ? undefined : list.query.data?.rows.find((row) => row.author?.id === authorId);
  const authorName = authorRow?.author === undefined || authorRow.author === null ? null : personLabel(authorRow.author, language);

  const clearAuthor = () => {
    const next = new URLSearchParams(search);
    next.delete('authorId');
    next.delete('offset');
    setSearch(next, true);
  };

  const columns: readonly AdminColumn<AdminPostRow>[] = [
    {
      id: 'author',
      header: translateAdmin(language, 'admin.posts.col.author'),
      primary: true,
      cell: (row) => {
        const author = personRef(row.author, language);
        return author === null ? <span style={{ color: INK2 }}>{personLabel(null, language)}</span> : <AdminEntityIdentity language={language} entity={author} />;
      },
    },
    { id: 'excerpt', header: translateAdmin(language, 'admin.posts.col.excerpt'), cell: (row) => <ExcerptCell row={row} language={language} /> },
    { id: 'type', header: translateAdmin(language, 'admin.posts.col.type'), cell: (row) => <AdminInterpretedBadge value={interpretPostType(row.type, language)} /> },
    { id: 'visibility', header: translateAdmin(language, 'admin.posts.col.visibility'), cell: (row) => <AdminInterpretedBadge value={interpretPostVisibility(row.visibility, language)} /> },
    {
      id: 'state',
      header: translateAdmin(language, 'admin.posts.col.state'),
      cell: (row) => <AdminInterpretedBadge value={interpretPostState(postStateOf(row, now), language)} />,
    },
    {
      /* LES GESTES DE LA LIGNE (#10392) : hors ligne, remise en ligne, audience — en un appui et
         une confirmation, sans ouvrir la fiche. L'effet est immédiat sur cette page de liste.
         Placés AVANT les compteurs (#10461) : à 1440 px ils tiennent dans la largeur visible ; à 1280 px
         (968 px de contenu, sous `@5xl`) cinq compteurs se retirent ; la cellule se replie ENTRE les
         gestes, jamais dans un libellé ; à 375 px la carte les pose sur leur propre ligne (`stacked`). */
      id: 'gestures',
      header: translateAdmin(language, 'admin.gesture.col'),
      stacked: true,
      cell: (row) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <AdminButton tone="secondary" onClick={() => setPreviewId(row.id)} data={{ 'data-admin-post-preview-open': row.id }}>
            {translateAdmin(language, 'admin.gesture.preview.open')}
          </AdminButton>
          <AdminPostGestureMenu
            language={language}
            post={{ id: row.id, state: postStateOf(row, now), visibility: row.visibility, moderationPriorVisibility: row.moderationPriorVisibility }}
            onAnnounce={announcer.announce}
            deps={deps}
            optimistic={{ key: listKey, apply: (before, intent, at) => applyGestureToRows(before as AdminPage<AdminPostRow>, row.id, intent, at) }}
          />
        </span>
      ),
    },
    { id: 'likes', header: translateAdmin(language, 'admin.posts.col.likes'), align: 'end', cell: (row) => formatCount(row.likeCount, language) },
    { id: 'comments', header: translateAdmin(language, 'admin.posts.col.comments'), align: 'end', priority: 3, cell: (row) => formatCount(row.commentCount, language) },
    { id: 'views', header: translateAdmin(language, 'admin.posts.col.views'), align: 'end', priority: 3, cell: (row) => formatCount(row.viewCount, language) },
    { id: 'reposts', header: translateAdmin(language, 'admin.posts.stat.reposts'), align: 'end', priority: 3, cell: (row) => formatCount(row.repostCount, language) },
    { id: 'shares', header: translateAdmin(language, 'admin.posts.stat.shares'), align: 'end', priority: 3, cell: (row) => formatCount(row.shareCount, language) },
    { id: 'bookmarks', header: translateAdmin(language, 'admin.posts.stat.bookmarks'), align: 'end', priority: 3, cell: (row) => formatCount(row.bookmarkCount, language) },
    {
      id: 'published',
      header: translateAdmin(language, 'admin.posts.col.published'),
      cell: (row) => <AdminMomentText moment={adminMomentOf(row.createdAt, now, language)} />,
    },
  ];

  const typeChips = POST_TABS.map((tab) => ({ value: tab, label: translateAdmin(language, `admin.posts.tab.${tab}`) }));

  return (
    <div className="grid gap-6" data-admin-screen="posts">
      <AdminPageHeader
        language={language}
        title={translateAdmin(language, 'admin.nav.posts')}
        place={{ section: 'posts' }}
        actions={
          <AdminButton popup="dialog" data={{ 'data-admin-posts-stats-open': '' }} onClick={() => setStatsOpen(true)}>
            <AdminGlyph name="chartBar" size={16} />
            {translateAdmin(language, 'admin.kit.stats')}
          </AdminButton>
        }
      />
      <AdminOfflineNotice language={language} />
      {authorId === undefined ? null : (
        <AdminInlineNotice
          tone="info"
          text={authorName === null ? translateAdmin(language, 'admin.posts.filter.authorUnknown') : translateAdmin(language, 'admin.posts.filter.author', { name: authorName })}
          action={
            <button
              type="button"
              data-admin-author-clear
              onClick={clearAuthor}
              className="rounded-chip px-3 text-caption font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{ minHeight: 44, color: BRAND, outlineColor: BRAND }}
            >
              {translateAdmin(language, 'admin.posts.filter.authorClear')}
            </button>
          }
        />
      )}
      <div className="grid gap-4">
        <AdminEntityList
          language={language}
          section="posts"
          list={list}
          columns={columns}
          rowKey={(row) => row.id}
          rowTarget={(row) => ({ kind: 'entity', entity: 'post', id: row.id })}
          caption={translateAdmin(language, 'admin.posts.caption')}
          empty={{ title: translateAdmin(language, 'admin.posts.empty') }}
          filteredEmpty={{ title: translateAdmin(language, 'admin.posts.filtered') }}
          toolbar={
            <div className="grid gap-3">
              <AdminListToolbar
                language={language}
                search={{ label: translateAdmin(language, 'admin.posts.search'), value: list.draft, onChange: list.setDraft }}
                filters={[
                  {
                    id: 'period',
                    label: translateAdmin(language, 'admin.posts.filter.period'),
                    value: list.state.filters.period ?? '',
                    options: [
                      { value: '', label: translateAdmin(language, 'admin.posts.period.all') },
                      ...POST_PERIODS.map((period) => ({ value: period, label: translateAdmin(language, `admin.posts.period.${period}`) })),
                    ],
                    onChange: (value) => list.filter('period', value),
                  },
                ]}
                secondary={[
                  {
                    id: 'visibility',
                    label: translateAdmin(language, 'admin.posts.filter.visibility'),
                    value: list.state.filters.visibility ?? '',
                    options: [all, ...POST_VISIBILITIES.map((visibility) => ({ value: visibility, label: interpretPostVisibility(visibility, language).label }))],
                    onChange: (value) => list.filter('visibility', value),
                  },
                  {
                    id: 'state',
                    label: translateAdmin(language, 'admin.gesture.filter.state'),
                    value: list.state.filters.state ?? '',
                    options: [all, ...ADMIN_POST_STATES.map((state) => ({ value: state, label: interpretPostState(state, language).label }))],
                    onChange: (value) => list.filter('state', value),
                  },
                  {
                    id: 'isDeleted',
                    label: translateAdmin(language, 'admin.posts.filter.deleted'),
                    value: list.state.filters.isDeleted === 'true' ? 'true' : '',
                    options: [
                      { value: '', label: translateAdmin(language, 'admin.posts.filter.deleted.no') },
                      { value: 'true', label: translateAdmin(language, 'admin.posts.filter.deleted.yes') },
                    ],
                    onChange: (value) => list.filter('isDeleted', value),
                  },
                  {
                    id: 'isPinned',
                    label: translateAdmin(language, 'admin.posts.filter.pinned'),
                    value: list.state.filters.isPinned ?? '',
                    options: [
                      all,
                      { value: 'true', label: translateAdmin(language, 'admin.posts.filter.pinned.yes') },
                      { value: 'false', label: translateAdmin(language, 'admin.posts.filter.pinned.no') },
                    ],
                    onChange: (value) => list.filter('isPinned', value),
                  },
                ]}
                onReset={list.reset}
                {...(total === undefined ? {} : { trailing: translateAdmin(language, 'admin.posts.count', { count: formatCount(total, language) }) })}
              />
              <AdminFilterChips
                label={translateAdmin(language, 'admin.posts.tabs.label')}
                options={typeChips}
                value={postTabOf(list.state.filters)}
                onChange={(value) => {
                  const tab = POST_TABS.find((candidate) => candidate === value);
                  if (tab !== undefined) list.filter('type', postTypeOfTab(tab));
                }}
              />
            </div>
          }
        />
      </div>
      <AdminDetailSheet language={language} id="posts-stats" title={translateAdmin(language, 'admin.kit.stats')} open={statsOpen} onClose={() => setStatsOpen(false)}>
        <AdminPostsStatsBand language={language} deps={deps} period={periodFilter === 'all' ? undefined : periodFilter} enabled={reach.opens('posts')} now={now} />
      </AdminDetailSheet>
      {previewId === null ? null : (
        <AdminPostPreview
          language={language}
          postId={previewId}
          rows={list.query.data?.rows ?? []}
          onNavigate={setPreviewId}
          onClose={() => setPreviewId(null)}
          onAnnounce={announcer.announce}
          deps={deps}
          now={now}
          listOptimistic={{ key: listKey, apply: (before, postId, intent, at) => applyGestureToRows(before as AdminPage<AdminPostRow>, postId, intent, at) }}
        />
      )}
      <AdminAnnouncement text={announcer.text} tone={announcer.tone} />
    </div>
  );
}

export default function AdminPostsScreen() {
  const language = currentAdminLanguage();
  suspendForAdminInterfaceCatalog(language);
  return (
    <AdminSectionScreen section="posts" language={language} title={translateAdmin(language, 'admin.nav.posts')}>
      {() => <AdminPostsPanel language={language} />}
    </AdminSectionScreen>
  );
}
