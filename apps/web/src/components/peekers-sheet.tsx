import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useRef, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { colorForName } from '@meeshy/shared/utils/conversation-colors';

import { accentOf } from '@/lib/accent';
import { conversationMembersQueryOptions, flattenConversationMembers, memberFromParticipant, type ConversationMember } from '@/lib/api/conversation-members';
import { peekingStore } from '@/lib/api/conversation-peeking';
import { apiDeps } from '@/lib/api/deps';
import { spellsIn, type PeekSpell } from '@/lib/api/peek-journal';
import { appQueryClient } from '@/lib/api/query-client';
import type { Conversation } from '@/lib/api/types';
import { time } from '@/lib/grouping';
import { PEEKERS_SHEET_TEXTS, type PeekersSheetTexts } from '@/lib/interface-catalogs/peekers-sheet-texts';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { servedRingOf, useRingDesign } from '@/lib/profile-decor/author-ring';
import { avatarOf, initialsOf, isGroup, peerOf, titleOf } from '@/lib/view/conversation';
import { useSpeaksAsGuest } from '@/lib/view/guest-focus';
import type { PeekersSheetRequest } from '@/lib/view/peekers-request';
import { usePeekersIn } from '@/lib/view/use-conversation-peeking';
import { peekerNameIn } from '@/lib/view/use-peek-spoken';
import { usePresence } from '@/lib/view/use-presence';

import { ConversationAvatar } from './conversation-avatar';
import { MemberAvatar } from './member-avatar';
import { Sheet } from './sheet';

/**
 * QUI ÉPIE (#26295) — ce qu'ouvre un toucher sur 👀. Un groupe dit COMBIEN,
 * puis QUI, maintenant ; une conversation privée dit QUAND : chaque épiage de
 * la session, le plus récent d'abord. La modale lit les magasins vivants :
 * ouverte, elle suit l'épiage sans se refermer.
 */
export function PeekersSheet({ request, onClose }: { readonly request: PeekersSheetRequest; readonly onClose: () => void }) {
  const { conversation, viewerId, opener } = request;
  const language = currentInterfaceLanguage();
  const own = PEEKERS_SHEET_TEXTS[language];
  const peekers = usePeekersIn(conversation.id);
  /* 👀 peut partir pendant la lecture : le focus revient alors à l'avatar d'à côté. */
  const beside = useRef(opener?.parentElement?.querySelector<HTMLElement>('a, button') ?? null);
  const frame = {
    onClose,
    restoreFocusTo: () => (opener?.isConnected === true ? opener : beside.current),
  };
  const body = { conversation, viewerId, language, own, peekers, frame };
  return isGroup(conversation) ? <GroupPeekers {...body} /> : <DirectPeeker {...body} />;
}

type Frame = { readonly onClose: () => void; readonly restoreFocusTo: () => HTMLElement | null };
type BodyProps = {
  readonly conversation: Conversation;
  readonly viewerId: string;
  readonly language: InterfaceLanguage;
  readonly own: PeekersSheetTexts;
  readonly peekers: readonly string[];
  readonly frame: Frame;
};

const PeekersFrame = ({ kind, title, headline, frame, children }: { readonly kind: 'group' | 'direct'; readonly title: string; readonly headline: ReactNode; readonly frame: Frame; readonly children: ReactNode }) => (
  <Sheet
    title={title}
    headline={
      <span aria-live="polite" className="flex items-center gap-3" style={{ fontSize: 18, lineHeight: 1.25 }}>
        {headline}
      </span>
    }
    presentation="bottom"
    bodyAs="div"
    dialogData={{ 'data-peekers-sheet': kind }}
    {...frame}
  >
    {children}
  </Sheet>
);

/** Au-delà, les épieurs que la passerelle n'a pas servis avec la conversation restent « Quelqu'un ». */
const NAMING_PAGES = 4;

/** Les fiches des épieurs : celles de la conversation d'abord, puis les membres, tant qu'il en manque une. */
function usePeekerCards(conversation: Conversation, peekers: readonly string[]): (userId: string) => ConversationMember | undefined {
  const guest = useSpeaksAsGuest();
  const carried = conversation.participants.map(memberFromParticipant);
  const among = (members: readonly ConversationMember[], userId: string) => members.find((member) => (member.userId ?? member.id) === userId && member.displayName !== '');
  const unnamed = peekers.some((userId) => among(carried, userId) === undefined);
  const { data, hasNextPage, isFetching, isError, fetchNextPage } = useInfiniteQuery({ ...conversationMembersQueryOptions(apiDeps, conversation.id), enabled: unnamed && !guest }, appQueryClient);
  const served = flattenConversationMembers(data) ?? [];
  const missing = unnamed && !guest && peekers.some((userId) => among(carried, userId) === undefined && among(served, userId) === undefined);
  const mayLoad = missing && hasNextPage && !isFetching && !isError && (data?.pages.length ?? 0) < NAMING_PAGES;
  useEffect(() => {
    if (mayLoad) void fetchNextPage();
  }, [mayLoad, fetchNextPage]);
  return (userId) => among(served, userId) ?? among(carried, userId);
}

function GroupPeekers({ conversation, viewerId, language, own, peekers, frame }: BodyProps) {
  const cardOf = usePeekerCards(conversation, peekers);
  const nameOf = peekerNameIn(conversation, viewerId);
  const template = new Intl.PluralRules(language).select(peekers.length) === 'one' ? (own.group.one ?? own.group.other) : own.group.other;
  const count = new Intl.NumberFormat(language).format(peekers.length);
  const [before = '', after = ''] = template.split('{count}').map((part) => part.trim());
  const title = peekers.length === 0 ? own.nobody : template.replace('{count}', count);
  return (
    <PeekersFrame
      kind="group"
      title={title}
      frame={frame}
      headline={
        peekers.length === 0 ? (
          title
        ) : (
          <>
            {before === '' ? null : <span>{before} </span>}
            <span data-peek-count="" className="tabular-nums leading-none" style={{ fontSize: 48 }}>
              {count}
            </span>
            {after === '' ? null : <span> {after}</span>}
          </>
        )
      }
    >
      {peekers.length === 0 ? null : (
        <ul className="px-4 pb-4">
          {peekers.map((userId) => {
            const card = cardOf(userId);
            const name = nameOf(userId) ?? card?.displayName ?? own.someone;
            const member: ConversationMember = { ...(card ?? { id: userId, userId, username: null, avatar: undefined, role: 'member' }), displayName: name };
            return (
              <li key={userId} data-peeker={userId} className="flex items-center gap-3" style={{ minHeight: 60 }}>
                <span aria-hidden="true" className="flex shrink-0">
                  <MemberAvatar member={member} accent={colorForName(name)} size={44} conversationId={conversation.id} />
                </span>
                <span className="min-w-0 truncate text-bubble font-medium" dir="auto">
                  {name}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </PeekersFrame>
  );
}

function DirectPeeker({ conversation, viewerId, language, own, peekers, frame }: BodyProps) {
  const spells = useStore(peekingStore, (state) => spellsIn(state, conversation.id));
  const name = titleOf(conversation, viewerId);
  const photo = avatarOf(conversation, viewerId);
  const peer = peerOf(conversation, viewerId);
  const presence = usePresence(peer);
  const ring = useRingDesign(servedRingOf(peer));
  const title = (peekers.length > 0 ? own.now : own.over).replace('{first}', () => name);
  return (
    <PeekersFrame
      kind="direct"
      title={title}
      frame={frame}
      headline={
        <>
          <span aria-hidden="true" className="flex shrink-0">
            <ConversationAvatar conversationId={conversation.id} initials={initialsOf(name)} color={accentOf(conversation)} size={52} presence={presence} ring={ring} {...(photo === undefined ? {} : { src: photo })} />
          </span>
          <span className="min-w-0 break-words">{title}</span>
        </>
      }
    >
      <ol className="flex flex-col gap-2 px-4 pt-2">
        {spells.map((spell) => (
          <SpellCard key={`${spell.userId}-${spell.startedAt}`} spell={spell} language={language} own={own} />
        ))}
      </ol>
      <p data-peek-note="" className="px-4 pb-6 pt-4 text-title" style={{ color: 'var(--color-ios-ink-2)' }}>
        {own.note}
      </p>
    </PeekersFrame>
  );
}

function SpellCard({ spell, language, own }: { readonly spell: PeekSpell; readonly language: InterfaceLanguage; readonly own: PeekersSheetTexts }) {
  const ongoing = spell.endedAt === null;
  return (
    <li
      data-peek-spell={ongoing ? 'ongoing' : 'over'}
      className="rounded-2xl px-4 py-2.5"
      style={{ backgroundColor: ongoing ? 'color-mix(in srgb, var(--color-ios-brand) 16%, var(--color-ios-surface))' : 'var(--color-ios-card)' }}
    >
      <dl className="grid grid-cols-2 gap-x-4">
        <SpellMoment label={own.started}>
          <Hour at={spell.startedAt} language={language} />
        </SpellMoment>
        <SpellMoment label={own.stopped}>{spell.endedAt === null ? <span style={{ color: 'var(--color-primary)' }}>{own.ongoing}</span> : <Hour at={spell.endedAt} language={language} />}</SpellMoment>
      </dl>
    </li>
  );
}

const SpellMoment = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <div className="min-w-0">
    <dt className="text-title" style={{ color: 'var(--color-ios-ink-2)' }}>
      {label}
    </dt>
    <dd className="text-bubble font-semibold tabular-nums">{children}</dd>
  </div>
);

const Hour = ({ at, language }: { readonly at: number; readonly language: InterfaceLanguage }) => <time dateTime={new Date(at).toISOString()}>{time(new Date(at), language)}</time>;
