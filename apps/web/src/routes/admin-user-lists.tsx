import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { CONVERSATION_TYPES } from '@/lib/admin/conversation-list';
import { AdminBadge } from '@/components/admin/badges';
import { AdminListToolbar } from '@/components/admin/list-toolbar';
import { AdminMomentText } from '@/components/admin/meta';
import { AdminEmptyState, AdminErrorState, AdminSkeleton } from '@/components/admin/states';
import { AdminPager } from '@/components/admin/pager';
import { BRAND, EDGE, INK, INK2, SURFACE } from '@/components/admin/tone';
import { interpretConversationState, interpretConversationType, interpretParticipantRole } from '@/lib/admin/interpret/enums';
import { conversationLabel, personLabel } from '@/lib/admin/interpret/labels';
import { formatBytes, formatCount } from '@/lib/admin/interpret/numbers';
import { adminDate, adminMomentOf, formatDuration } from '@/lib/admin/interpret/time';
import { usePrismeDuMembreComplet } from '@/lib/admin/prisme-membre-hook';

import { CollapsibleSection } from '@/components/collapsible-section';
import { Sheet } from '@/components/sheet';
import {
  ADMIN_CONVERSATIONS_PAGE_SIZE,
  ADMIN_USER_CONVERSATION_SORTS,
  adminUserConversationsQueryKey,
  adminUserConversationsRootKey,
  type AdminUserConversationSort,
  loadAdminUserConversations,
  type AdminConversation,
} from '@/lib/api/admin-user-conversations';
import {
  ADMIN_MEDIA_PAGE_SIZE,
  adminUserMediaQueryKey,
  loadAdminUserMedia,
  type AdminMedia,
} from '@/lib/api/admin-user-media';
import type { AdminDeps } from '@/lib/api/admin';
import type { AdminUserDetail } from '@/lib/api/admin-user-detail';
import { apiDeps } from '@/lib/api/deps';
import type { Viewer } from '@/lib/api/viewer';
import { translateAdmin, type AdminLanguage } from '@/lib/i18n-admin-catalog';
import { useOnline } from '@/lib/net/online';

import { Link } from './route-table';
import { AdminConversationReading } from './admin-conversation-reading';
import { AdminConversationSettingsSheet } from './admin-conversation-settings-sheet';

/**
 * **CE QU'UN MEMBRE A CRÉÉ, ET OÙ IL PARLE** (#6819, étendu par #6862) — les
 * deux dernières surfaces de la fiche, toutes deux en LECTURE.
 *
 * ## Pagination par OFFSET, comme le reste de l'administration
 *
 * `LensPaginationFooter` et `paginationStateOf` supposent un
 * `useInfiniteQuery` (`hasNextPage`, `isFetchingNextPage`) : c'est la
 * mécanique du FIL, taillée pour un défilement sans fin. Ces deux listes-ci
 * sont courtes et paginées par offset, et `admin-users.tsx` a déjà tranché la
 * question — Précédents / Suivants. Emprunter la mécanique du fil aurait
 * introduit deux motifs de pagination dans une même section.
 *
 * ## Un média protégé se DIT, il ne disparaît pas
 *
 * La passerelle le laisse dans la liste et met ses URL à `null`. Une vignette
 * absente est donc un état LÉGITIME — « ce média existe et ne se montre pas »
 * — et jamais un échec de chargement. Le rendre comme une image cassée
 * mentirait sur ce qui s'est passé.
 *
 * ## UNE LIGNE DE CONVERSATION OUVRE LA VRAIE VUE (#6862, lot C)
 *
 * Elle était INERTE : un `<li>` qui affichait un titre et rien de plus.
 * C'est le défaut que `liste-ouvre-sa-fiche.test.ts` est né pour attraper, et
 * la loi 4 sous sa forme la plus discrète — non pas un contrôle sans effet,
 * mais un contrôle qui n'existe pas là où l'administrateur le cherche.
 *
 * Elle ouvre désormais une MODALE (`Sheet`, `<dialog>` natif : piège de focus,
 * Échap, retour matériel Android) qui monte `AdminConversationReading` — le
 * MÊME composant que `/adm/conversations/$id`, donc la même vue que le
 * produit, avec **le Prisme DU MEMBRE** : on lit ce que ce membre-là a lu, pas
 * la traduction que l'administrateur aurait vue.
 *
 * ## « CONFIGURER » OUVRE LES ÉCRITURES SOUVERAINES (#7845, #7999)
 *
 * Titre, description, images, droits d'écriture, archive, fermeture, et le
 * rang ou le retrait du membre — sans que l'administrateur soit membre de la
 * conversation (`AdminConversationSettingsSheet`). Le geste n'existe que pour
 * qui a la section Conversations (`gerer`, résolu par la fiche depuis
 * `GET /me/permissions`) : la passerelle garde ces écritures par
 * `canManageConversations` au rang ADMIN, et un bouton qui rend un 403 à qui le
 * touche est pire que son absence. Après une écriture, TOUTES les pages de la
 * liste sont invalidées (`adminUserConversationsRootKey`) : un archivage change
 * ce que chaque tri et chaque filtre rendent.
 */

const CARTE = { backgroundColor: SURFACE, border: `1px solid ${EDGE}` } as const;

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2';

/**
 * Le pied d'une liste de la fiche : le PAGER du kit (#25496), à taille de page fixe — l'intervalle
 * sur le total servi, puis Précédents / Suivants.
 */
function Pagination({
  language,
  offset,
  count,
  total,
  hasMore,
  taille,
  onOffset,
}: {
  readonly language: AdminLanguage;
  readonly offset: number;
  readonly count: number;
  readonly total: number;
  readonly hasMore: boolean;
  readonly taille: number;
  readonly onOffset: (valeur: number) => void;
}) {
  return (
    <AdminPager
      language={language}
      offset={offset}
      limit={taille}
      count={count}
      total={total}
      hasMore={hasMore}
      pageSizes={[taille]}
      onPage={(next) => (next.offset === undefined ? undefined : onOffset(Math.max(0, next.offset)))}
    />
  );
}

/**
 * **UNE ABSENCE S'EXPLIQUE** (#6862, revue-correction) — un échec de requête
 * rendait « ce membre n'a rien publié », c'est-à-dire un FAIT au lieu d'une
 * panne. Un vide avalé ressemble trait pour trait à un vide légitime, et il se
 * lit comme une réponse : l'administrateur classe le dossier.
 *
 * Hors ligne, c'est la coupure qu'on nomme ; en ligne, c'est la passerelle qui
 * n'a pas répondu. Les confondre ferait chercher une panne là où il n'y a qu'un
 * tunnel. Mêmes clés que la section Agent, qui portait déjà cette distinction.
 */
function Absence({ language, online, retrying, onRetry }: { readonly language: AdminLanguage; readonly online: boolean; readonly retrying: boolean; readonly onRetry: () => void }) {
  return (
    <div data-admin-absence="">
      {online ? (
        <AdminErrorState language={language} message={translateAdmin(language, 'admin.convList.unavailable')} retrying={retrying} onRetry={onRetry} />
      ) : (
        <p className="text-caption" style={{ color: INK2 }}>
          {translateAdmin(language, 'admin.offline')}
        </p>
      )}
    </div>
  );
}

export function AdminUserMediaSection({
  userId,
  language,
  deps = apiDeps,
}: {
  readonly userId: string;
  readonly language: AdminLanguage;
  /** Le port, injectable — MÊME porte que la section des conversations : une
   * asymétrie entre deux sections jumelles rend l'une mesurable et l'autre
   * non, ce qui décide en silence de ce qui sera gardé. */
  readonly deps?: AdminDeps;
}) {
  const online = useOnline();
  const [offset, setOffset] = useState(0);
  const page = useQuery({
    queryKey: adminUserMediaQueryKey(userId, offset),
    queryFn: async ({ signal }) => {
      const resultat = await loadAdminUserMedia({ ...deps, userId, offset, signal });
      if (!resultat.ok) throw new Error(resultat.error);
      return resultat.data;
    },
    retry: false,
    placeholderData: keepPreviousData,
  });

  return (
    <CollapsibleSection id="admin-media" title={translateAdmin(language, 'admin.media.title')} card={false}>
      {page.isPending ? (
        <AdminSkeleton rows={3} />
      ) : page.data === undefined ? (
        <Absence language={language} online={online} retrying={page.isFetching} onRetry={() => void page.refetch()} />
      ) : page.data.medias.length === 0 ? (
        <AdminEmptyState title={translateAdmin(language, 'admin.media.empty')} />
      ) : (
        <>
          <ul className="grid gap-2" aria-busy={page.isPlaceholderData} style={{ opacity: page.isPlaceholderData ? 0.6 : 1 }}>
            {page.data.medias.map((media) => (
              <MediaRow key={media.id} media={media} language={language} />
            ))}
          </ul>
          <Pagination
            language={language}
            offset={offset}
            count={page.data.medias.length}
            total={page.data.total}
            hasMore={page.data.hasMore}
            taille={ADMIN_MEDIA_PAGE_SIZE}
            onOffset={setOffset}
          />
        </>
      )}
    </CollapsibleSection>
  );
}

/** Le GENRE d'un média, dit en mots — « Image », « Vidéo », « Audio », « Document » — jamais son type MIME brut. */
function mediaKind(mimeType: string, language: AdminLanguage): string {
  if (mimeType.startsWith('image/')) return translateAdmin(language, 'admin.people.media.kind.image');
  if (mimeType.startsWith('video/')) return translateAdmin(language, 'admin.people.media.kind.video');
  if (mimeType.startsWith('audio/')) return translateAdmin(language, 'admin.people.media.kind.audio');
  return translateAdmin(language, 'admin.people.media.kind.document');
}

function MediaRow({ media, language }: { readonly media: AdminMedia; readonly language: AdminLanguage }) {
  return (
    <li data-admin-media={media.id} className="flex items-center gap-3 rounded-card px-4 py-3" style={CARTE}>
      <div className="min-w-0 flex-1">
        <p className="break-words text-body" style={{ color: INK }}>
          {media.originalName === '' ? translateAdmin(language, 'admin.people.media.unnamed') : media.originalName}
        </p>
        <p className="break-words text-caption" style={{ color: INK2 }}>
          {[
            mediaKind(media.mimeType, language),
            formatBytes(media.fileSize, language),
            media.duration === null ? null : formatDuration(media.duration, 's', language),
            media.createdAt === null ? null : adminDate(media.createdAt, language),
            translateAdmin(language, media.source === 'message' ? 'admin.media.fromMessage' : 'admin.media.fromPost'),
          ]
            .filter((part): part is string => part !== null && part !== '')
            .join(' · ')}
        </p>
      </div>
      {media.isProtected ? (
        <span className="shrink-0 text-caption" style={{ color: 'var(--color-danger)' }}>
          {translateAdmin(language, 'admin.media.protected')}
        </span>
      ) : null}
    </li>
  );
}

/**
 * LE NOM D'UNE CONVERSATION — son titre, ou à défaut les noms de ses membres (« Awa et Jean »,
 * « Awa, Jean et 3 autres »), jamais son identifiant : un identifiant n'est pas un nom.
 */
const nameOf = (conversation: AdminConversation, language: AdminLanguage): string =>
  conversationLabel(
    { title: conversation.title, type: conversation.type, participants: conversation.participants, total: conversation.memberCount },
    language,
  );

/**
 * LE VIEWER DE LA MODALE EST LE MEMBRE, pas l'administrateur.
 *
 * `isMineOf` compare `message.senderId` à l'identifiant du lecteur : servir
 * l'administrateur mettrait TOUTES les prises de parole du côté « reçu »,
 * y compris celles du membre — une conversation qu'il n'a jamais vue ainsi.
 * `isAnonymous: false` : on regarde un COMPTE, par définition.
 */
function viewerDuMembre(membre: AdminUserDetail, language: AdminLanguage): Viewer {
  return {
    id: membre.id,
    handle: membre.username,
    displayName: personLabel(membre, language),
    isAnonymous: false,
    ...(membre.avatar === '' ? {} : { avatar: membre.avatar }),
  };
}

export function AdminUserConversationsSection({
  membre,
  language,
  onAnnounce = () => undefined,
  gerer = null,
  deps = apiDeps,
  now = () => new Date(),
}: {
  readonly membre: AdminUserDetail;
  readonly language: AdminLanguage;
  /** L'horloge, injectable : « il y a 3 h » se fixe dans un témoin. */
  readonly now?: () => Date;
  /** Le verdict d'une configuration, dit au lecteur d'écran par la fiche. */
  readonly onAnnounce?: (texte: string) => void;
  /** La fiche d'administration d'une conversation, dans l'espace courant — `null` pour qui n'a pas la section des conversations. */
  readonly gerer?: 'adminConversation' | 'admConversation' | null;
  /** Le port, injectable — voir `AdminConversationReading`, même raison. */
  readonly deps?: AdminDeps;
}) {
  const online = useOnline();
  const [offset, setOffset] = useState(0);
  /** La conversation OUVERTE, `null` au repos — jamais un booléen : la modale
   * doit savoir LAQUELLE elle lit, et la remonter à chaque ouverture remet le
   * motif à zéro, ce qui est voulu (un motif par lecture). */
  const [ouverte, setOuverte] = useState<AdminConversation | null>(null);
  /** La conversation dont la feuille « Configurer » est ouverte — même raison. */
  const [configuree, setConfiguree] = useState<AdminConversation | null>(null);
  const client = useQueryClient();

  const [tri, setTri] = useState<AdminUserConversationSort>('lastMessageAt');
  const [ordre, setOrdre] = useState<'asc' | 'desc'>('desc');
  const [type, setType] = useState('');

  const page = useQuery({
    queryKey: adminUserConversationsQueryKey(membre.id, offset, type, tri, ordre),
    queryFn: async ({ signal }) => {
      const resultat = await loadAdminUserConversations({ ...deps, userId: membre.id, offset, type, sortBy: tri, sortOrder: ordre, signal });
      if (!resultat.ok) throw new Error(resultat.error);
      return resultat.data;
    },
    retry: false,
    placeholderData: keepPreviousData,
  });

  const prisme = usePrismeDuMembreComplet({
    systemLanguage: membre.systemLanguage,
    regionalLanguage: membre.regionalLanguage,
    customDestinationLanguage: membre.customDestinationLanguage,
    deviceLocale: membre.adminMetadata?.deviceLocale ?? null,
  });

  return (
    <>
      <CollapsibleSection id="admin-conv" title={translateAdmin(language, 'admin.conv.title')} card={false}>
        {/* La barre du kit : mêmes libellés, même passage à la ligne, et les ancres que cet onglet
            publiait déjà (`data-admin-user-conv-*`) posées à côté de `data-admin-filter`. Pas de
            « Réinitialiser » : trier ou filtrer ce volet ne s'est jamais annulé d'un geste. */}
        <div className="pb-4">
          <AdminListToolbar
            language={language}
            filters={[
              {
                id: 'admin-user-conv-sort',
                anchor: 'data-admin-user-conv-sort',
                label: translateAdmin(language, 'admin.list.sort'),
                value: tri,
                defaultValue: 'lastMessageAt',
                options: ADMIN_USER_CONVERSATION_SORTS.map((valeur) => ({
                  value: valeur,
                  label: translateAdmin(language, valeur === 'lastMessageAt' ? 'admin.col.lastMessage' : 'admin.col.createdOn'),
                })),
                onChange: (valeur) => {
                  setTri(valeur === 'createdAt' ? 'createdAt' : 'lastMessageAt');
                  setOffset(0);
                },
              },
              {
                id: 'admin-user-conv-order',
                anchor: 'data-admin-user-conv-order',
                label: translateAdmin(language, 'admin.list.order'),
                value: ordre,
                defaultValue: 'desc',
                options: [
                  { value: 'desc', label: translateAdmin(language, 'admin.list.newest') },
                  { value: 'asc', label: translateAdmin(language, 'admin.list.oldest') },
                ],
                onChange: (valeur) => {
                  setOrdre(valeur === 'asc' ? 'asc' : 'desc');
                  setOffset(0);
                },
              },
              {
                id: 'admin-user-conv-type',
                anchor: 'data-admin-user-conv-type',
                label: translateAdmin(language, 'admin.col.type'),
                value: type,
                options: [
                  { value: '', label: translateAdmin(language, 'admin.list.all') },
                  ...CONVERSATION_TYPES.map((valeur) => ({ value: valeur, label: interpretConversationType(valeur, language).label })),
                ],
                onChange: (valeur) => {
                  setType(valeur);
                  setOffset(0);
                },
              },
            ]}
          />
        </div>
        {page.isPending ? (
          <AdminSkeleton rows={3} />
        ) : page.data === undefined ? (
          <Absence language={language} online={online} retrying={page.isFetching} onRetry={() => void page.refetch()} />
        ) : page.data.conversations.length === 0 ? (
          <AdminEmptyState title={translateAdmin(language, 'admin.conv.empty')} />
        ) : (
          <>
            <ul className="grid gap-2" aria-busy={page.isPlaceholderData} style={{ opacity: page.isPlaceholderData ? 0.6 : 1 }}>
              {page.data.conversations.map((conversation) => (
                <ConversationRow
                  key={conversation.id}
                  conversation={conversation}
                  language={language}
                  onOpen={() => setOuverte(conversation)}
                  onConfigure={gerer === null ? null : () => setConfiguree(conversation)}
                  gerer={gerer}
                  now={now()}
                />
              ))}
            </ul>
            <Pagination
              language={language}
              offset={offset}
              count={page.data.conversations.length}
              total={page.data.total}
              hasMore={page.data.hasMore}
              taille={ADMIN_CONVERSATIONS_PAGE_SIZE}
              onOffset={setOffset}
            />
          </>
        )}
      </CollapsibleSection>

      {ouverte === null ? null : (
        <Sheet
          title={nameOf(ouverte, language)}
          closeLabel={translateAdmin(language, 'admin.kit.close')}
          bodyAs="div"
          onClose={() => setOuverte(null)}
        >
          <div className="flex min-h-0 flex-1 flex-col" data-admin-conversation-sheet={ouverte.id}>
            <AdminConversationReading
              conversationId={ouverte.id}
              language={language}
              prisme="membre"
              readerLanguages={prisme.languages}
              viewer={viewerDuMembre(membre, language)}
              deps={deps}
            />
          </div>
        </Sheet>
      )}

      {configuree === null ? null : (
        <AdminConversationSettingsSheet
          conversation={configuree}
          userId={membre.id}
          language={language}
          deps={deps}
          onAnnounce={onAnnounce}
          onClose={() => setConfiguree(null)}
          onChanged={() => {
            void client.invalidateQueries({ queryKey: adminUserConversationsRootKey(membre.id) });
          }}
        />
      )}
    </>
  );
}

/**
 * LA LIGNE EST UN BOUTON, pas un `<li>` cliquable : le clavier, le focus et le
 * rôle viennent avec, et le lecteur d'écran annonce qu'il y a quelque chose à
 * ouvrir. Un `onClick` posé sur le `<li>` aurait le même effet à la souris et
 * aucun au clavier — la moitié des lecteurs, silencieusement.
 */
function ConversationRow({
  conversation,
  language,
  onOpen,
  onConfigure,
  gerer,
  now,
}: {
  readonly conversation: AdminConversation;
  readonly language: AdminLanguage;
  readonly onOpen: () => void;
  readonly onConfigure: (() => void) | null;
  readonly gerer: 'adminConversation' | 'admConversation' | null;
  readonly now: Date;
}) {
  const closed = conversation.closedAt !== null || !conversation.isActive;
  const adhesion = conversation.membership;
  return (
    <li data-admin-conversation={conversation.id} className="flex items-stretch gap-2">
      <button
        type="button"
        data-admin-conversation-open={conversation.id}
        onClick={onOpen}
        className={`btn-press-fade flex w-full items-center gap-3 rounded-card px-4 py-3 text-start ${FOCUS}`}
        style={{ ...CARTE, minHeight: 44, outlineColor: BRAND }}
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-body" style={{ color: INK }}>
            {/* Un DIRECT n'a pas de titre propre (D-75) : il porte le nom de l'autre, que cette route
                ne sert pas — « Conversation sans titre », jamais son identifiant (un identifiant n'est
                pas un nom). */}
            {nameOf(conversation, language)}
          </p>
          <p className="truncate text-caption" style={{ color: INK2 }}>
            {interpretConversationType(conversation.type, language).label}
            {' · '}
            {translateAdmin(language, 'admin.conv.members', { count: String(conversation.memberCount) })}
          </p>
          {/* Ce que la passerelle sert déjà et que la ligne taisait (audit 2026-10-04) : volume, dernier
              message, état fermé, et la place du MEMBRE dans la conversation. */}
          <p data-admin-conversation-facts className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption" style={{ color: INK2 }}>
            {conversation.messageCount === null ? null : (
              <span>{translateAdmin(language, 'admin.people.conv.messages', { count: formatCount(conversation.messageCount, language) })}</span>
            )}
            <span>
              {conversation.lastMessageAt === null ? (
                translateAdmin(language, 'admin.people.conv.noMessage')
              ) : (
                <>
                  {translateAdmin(language, 'admin.people.conv.lastMessage')}{' '}
                  <AdminMomentText moment={adminMomentOf(conversation.lastMessageAt, now, language)} />
                </>
              )}
            </span>
            {adhesion === null ? null : adhesion.isActive ? (
              <span>
                {adhesion.joinedAt === null
                  ? interpretParticipantRole(adhesion.role, language).label
                  : translateAdmin(language, 'admin.people.conv.membership', {
                      role: interpretParticipantRole(adhesion.role, language).label,
                      date: adminDate(adhesion.joinedAt, language),
                    })}
              </span>
            ) : (
              <AdminBadge tone="neutral">{translateAdmin(language, 'admin.people.conv.left')}</AdminBadge>
            )}
            {closed ? <AdminBadge tone="warning">{interpretConversationState('closed', language).label}</AdminBadge> : null}
          </p>
        </div>
      </button>
      {onConfigure === null ? null : (
        <button
          type="button"
          data-admin-conversation-configure={conversation.id}
          aria-label={`${translateAdmin(language, 'admin.conv.configure')} — ${nameOf(conversation, language)}`}
          onClick={onConfigure}
          className={`btn-press-fade grid shrink-0 place-items-center rounded-card px-3 text-caption font-semibold ${FOCUS}`}
          style={{ ...CARTE, color: 'var(--color-ios-brand)', minHeight: 44, outlineColor: BRAND }}
        >
          {translateAdmin(language, 'admin.conv.configure')}
        </button>
      )}
      {gerer === null ? null : (
        <Link
          to={gerer}
          params={{ conversation: conversation.id }}
          data-admin-conversation-manage={conversation.id}
          className={`btn-press-fade grid shrink-0 place-items-center rounded-card px-3 text-caption font-semibold ${FOCUS}`}
          style={{ ...CARTE, color: 'var(--color-ios-brand)', minHeight: 44, outlineColor: BRAND }}
        >
          {translateAdmin(language, 'admin.conv.manage')}
        </Link>
      )}
    </li>
  );
}
