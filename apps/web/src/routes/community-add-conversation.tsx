import { useInfiniteQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { Avatar } from '@/components/avatar';
import { GlyphSvg } from '@/components/glyph';
import { COMMUNITIES_GLYPHS } from '@/components/glyphs-communities';
import { Sheet } from '@/components/sheet';
import type { CommunitySummary } from '@/lib/api/communities';
import { performAddConversationToCommunity, type AddConversationOutcome, type CommunityActionDeps } from '@/lib/api/community-actions';
import { conversationsQuery } from '@/lib/api/conversations';
import type { Conversation } from '@/lib/api/types';
import { addableConversationsOf, communityAccent } from '@/lib/communities/view';
import { translateMembership, type CommunityMembershipCatalogKey } from '@/lib/i18n-community-membership-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { initialsOf } from '@/lib/view/conversation';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';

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
} as const satisfies Readonly<Record<AddConversationOutcome['status'], CommunityMembershipCatalogKey>>;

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
  readonly onDone: (status: string) => void;
}) {
  const t = translateMembership;
  const online = useOnline();
  const [query, setQuery] = useState('');
  const list = useInfiniteQuery(conversationsQuery(deps), deps.queryClient);
  const offered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase(language);
    const addable = addableConversationsOf(list.data ?? []);
    return needle === '' ? addable : addable.filter((conversation) => titleOf(conversation).toLocaleLowerCase(language).includes(needle));
  }, [list.data, query, language]);

  const add = (conversation: Conversation) => {
    if (!online) return;
    onClose();
    void performAddConversationToCommunity({ community, conversation, deps }).then((outcome) => onDone(t(language, STATUS_KEY[outcome.status])));
  };

  return (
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
        return (
          <li key={conversation.id}>
            <button
              type="button"
              disabled={!online}
              onClick={() => add(conversation)}
              data-community-add-conversation-candidate={conversation.id}
              className={`${PRESS_FEEDBACK} flex w-full items-center gap-3 px-4 py-2 text-start focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:opacity-60`}
              style={{ minHeight: ROW_MIN_HEIGHT, outlineColor: 'var(--color-ios-brand)' }}
            >
              <span aria-hidden="true" className="shrink-0">
                <Avatar initials={initialsOf(title)} color={communityAccent(title)} size={40} {...(conversation.avatar === undefined ? {} : { src: conversation.avatar })} />
              </span>
              <span className="min-w-0 flex-1 truncate text-body font-medium" style={{ color: 'var(--color-ios-ink)' }}>
                {title}
              </span>
              <span aria-hidden="true" style={{ color: 'var(--color-ios-brand)' }}>
                <GlyphSvg glyph={COMMUNITIES_GLYPHS.plusCircle} size={22} />
              </span>
            </button>
          </li>
        );
      })}
      {offered.length === 0 && list.data !== undefined ? (
        <li className="px-4 py-6 text-center text-body" style={{ color: 'var(--color-ios-ink-2)' }} data-community-add-conversation-empty>
          {t(language, 'community.conversations.add.empty')}
        </li>
      ) : null}
    </Sheet>
  );
}
