import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';

import { ConversationAvatar, PeekSpoken } from '@/components/conversation-avatar';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { MeeshySkeleton, meeshySkeletonLineRatio } from '@/components/kit/meeshy-skeleton';
import { COMMUNITIES_GLYPHS } from '@/components/glyphs-communities';
import { Sheet } from '@/components/sheet';
import type { CommunitySummary } from '@/lib/api/communities';
import { performAddConversationToCommunity, type AddConversationOutcome, type CommunityActionDeps } from '@/lib/api/community-actions';
import { conversationsQuery, loadNextConversations } from '@/lib/api/conversations';
import type { Conversation } from '@/lib/api/types';
import { addableConversationsOf, belongsToAnotherCommunity, communityAccent } from '@/lib/communities/view';
import { translate } from '@/lib/i18n-catalog';
import { translateMembership, type CommunityMembershipCatalogKey } from '@/lib/i18n-community-membership-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { initialsOf } from '@/lib/view/conversation';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';
import type { AnnouncementTone } from '@/lib/view/use-live-announcer';
import { useLoadMoreSentinel } from '@/lib/view/use-load-more-sentinel';

/**
 * **AJOUTER UNE CONVERSATION À LA COMMUNAUTÉ** (#21932) — miroir
 * `AddChannelSheet` / `CommunityAddChannelScreen` d'iOS, dans la forme de la
 * feuille « Inviter » : les conversations que le lecteur administre, lues dans
 * le cache de la liste (aucune attente quand la Lentille les a chargées),
 * filtrées à la frappe. Toucher l'une la rattache : la feuille se ferme au
 * geste, la ligne paraît aussitôt dans l'onglet Conversations
 * (`performAddConversationToCommunity`), et le bilan se dit chez l'hôte.
 */

const ROW_MIN_HEIGHT = 56;

const STATUS_KEY = {
  added: 'community.conversations.add.done',
  refused: 'community.conversations.add.refused',
  error: 'community.conversations.add.failed',
  offline: 'community.membership.offline',
  throttled: 'community.invite.throttled',
} as const satisfies Readonly<Record<Exclude<AddConversationOutcome['status'], 'tooMany'>, CommunityMembershipCatalogKey>>;

const TONE = { added: 'neutral', refused: 'error', error: 'error', offline: 'neutral', throttled: 'error', tooMany: 'error' } as const satisfies Readonly<
  Record<AddConversationOutcome['status'], AnnouncementTone>
>;

/** Un salon trop peuplé pour un seul geste (#22208) : le plafond SERVI, sans proposer de réessayer. */
const statusOf = (language: InterfaceLanguage, outcome: AddConversationOutcome): string =>
  outcome.status === 'tooMany'
    ? translateMembership(language, 'community.conversations.add.tooMany', { limit: new Intl.NumberFormat(language).format(outcome.limit) })
    : translateMembership(language, STATUS_KEY[outcome.status]);

const SKELETON_ROWS = [0, 1, 2] as const;

const titleOf = (conversation: Conversation): string => conversation.title ?? conversation.identifier ?? conversation.id;

export default function CommunityAddConversationSheet({
  community,
  deps,
  language,
  onClose,
  onDone,
}: {
  readonly community: CommunitySummary;
  readonly deps: CommunityActionDeps;
  readonly language: InterfaceLanguage;
  readonly onClose: () => void;
  readonly onDone: (status: string, tone: AnnouncementTone) => void;
}) {
  const t = translateMembership;
  const online = useOnline();
  const [query, setQuery] = useState('');
  const list = useInfiniteQuery(conversationsQuery(deps), deps.queryClient);
  const offered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase(language);
    const addable = addableConversationsOf(list.data ?? [], community.id);
    return needle === '' ? addable : addable.filter((conversation) => titleOf(conversation).toLocaleLowerCase(language).includes(needle));
  }, [list.data, query, language, community.id]);
  const [moving, setMoving] = useState<Conversation | null>(null);

  const canLoadMore = list.hasNextPage && !list.isFetchingNextPage && !list.isFetchNextPageError;
  const viewport = useRef<Element | null>(null);
  const sentinel = useLoadMoreSentinel({ root: viewport, rootMargin: '0px 0px 240px 0px', enabled: canLoadMore, onReach: () => void loadNextConversations(deps.queryClient, list) });
  const searching = query.trim() !== '';
  useEffect(() => {
    if (searching && offered.length === 0 && canLoadMore) void loadNextConversations(deps.queryClient, list);
  }, [searching, offered.length, canLoadMore, list, deps.queryClient]);

  const add = (conversation: Conversation) => {
    if (!online) return;
    setMoving(null);
    onClose();
    void performAddConversationToCommunity({ community, conversation, deps }).then((outcome) => onDone(statusOf(language, outcome), TONE[outcome.status]));
  };

  const pick = (conversation: Conversation) => (belongsToAnotherCommunity(conversation, community.id) ? setMoving(conversation) : add(conversation));
  const members = new Intl.NumberFormat(language);

  return (
    <>
      <Sheet
        title={t(language, 'community.conversations.add')}
        searchLabel={t(language, 'community.conversations.add.search')}
        searchPlaceholder={t(language, 'community.conversations.add.search')}
        search={query}
        onSearchChange={setQuery}
        dialogData={{ 'data-community-add-conversation': community.id }}
        onClose={onClose}
      >
        {online ? null : (
          <li role="status" className="px-4 py-2 text-caption" style={{ color: 'var(--color-ios-ink-2)' }} data-community-add-conversation-offline>
            {t(language, 'community.membership.offline')}
          </li>
        )}
        {offered.map((conversation) => {
          const title = titleOf(conversation);
          const elsewhere = belongsToAnotherCommunity(conversation, community.id);
          return (
            <li key={conversation.id}>
              <button
                type="button"
                disabled={!online}
                onClick={() => pick(conversation)}
                data-community-add-conversation-candidate={conversation.id}
                className={`${PRESS_FEEDBACK} flex w-full items-center gap-3 px-4 py-2 text-start focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:opacity-60`}
                style={{ minHeight: ROW_MIN_HEIGHT, outlineColor: 'var(--color-ios-brand)' }}
              >
                <span aria-hidden="true" className="shrink-0">
                  <ConversationAvatar conversationId={conversation.id} initials={initialsOf(title)} color={communityAccent(title)} size={40} {...(conversation.avatar === undefined ? {} : { src: conversation.avatar })} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-body font-medium" style={{ color: 'var(--color-ios-ink)' }}>
                    {title}
                  </span>
                  <PeekSpoken conversationId={conversation.id} language={language} />
                  <span className="flex min-w-0 items-center gap-2 text-caption">
                    {conversation.memberCount > 0 ? (
                      <span className="flex shrink-0 items-center gap-1" style={{ color: 'var(--color-ios-ink-2)' }}>
                        <Glyph name="users" size={13} />
                        <span data-community-add-conversation-members className="tabular-nums">
                          {members.format(conversation.memberCount)}
                        </span>
                      </span>
                    ) : null}
                    {elsewhere ? (
                      <span data-community-add-conversation-elsewhere className="truncate font-semibold" style={{ color: 'var(--color-warning)' }}>
                        {t(language, 'community.conversations.add.otherCommunity')}
                      </span>
                    ) : null}
                  </span>
                </span>
                <span aria-hidden="true" style={{ color: elsewhere ? 'var(--color-warning)' : 'var(--color-ios-brand)' }}>
                  <GlyphSvg glyph={elsewhere ? COMMUNITIES_GLYPHS.arrowsLeftRight : COMMUNITIES_GLYPHS.plusCircle} size={22} />
                </span>
              </button>
            </li>
          );
        })}
        {list.data === undefined && !list.isError
          ? SKELETON_ROWS.map((index) => (
              <li key={index} aria-hidden="true" data-community-add-conversation-skeleton className="flex items-center gap-3 px-4 py-2" style={{ minHeight: ROW_MIN_HEIGHT }}>
                <MeeshySkeleton shape={{ kind: 'circle', diameter: 40 }} />
                <span className="min-w-0 flex-1">
                  <MeeshySkeleton shape={{ kind: 'line', widthRatio: meeshySkeletonLineRatio(index) }} />
                </span>
              </li>
            ))
          : null}
        {list.data === undefined && list.isError ? (
          <li role="alert" className="grid justify-items-center gap-2 px-4 py-6 text-center">
            <p className="text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
              {t(language, 'community.conversations.add.error')}
            </p>
            <button
              type="button"
              onClick={() => void list.refetch()}
              data-community-add-conversation-retry
              className={`${PRESS_FEEDBACK} rounded-chip px-4 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2`}
              style={{ minHeight: 44, color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
            >
              {t(language, 'community.members.retry')}
            </button>
          </li>
        ) : null}
        {list.hasNextPage ? <li ref={sentinel.observe} aria-hidden="true" style={{ height: 1 }} /> : null}
        {offered.length === 0 && list.data !== undefined && !list.hasNextPage ? (
          <li className="px-4 py-6 text-center text-body" style={{ color: 'var(--color-ios-ink-2)' }} data-community-add-conversation-empty>
            {t(language, 'community.conversations.add.empty')}
          </li>
        ) : null}
      </Sheet>
      {moving === null ? null : (
        <ConfirmDialog
          name="community-conversation-move"
          title={t(language, 'community.conversations.move.confirm.title')}
          body={t(language, 'community.conversations.move.confirm.body')}
          cancelLabel={translate(language, 'common.cancel')}
          confirmLabel={t(language, 'community.conversations.move.confirm.action')}
          tone="default"
          onCancel={() => setMoving(null)}
          onConfirm={() => add(moving)}
        />
      )}
    </>
  );
}
