import type { Message } from '@/lib/api/types';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import type { FlatRowMode } from '@/lib/reading-mode/decision';
import { AVATAR_FRAME, AVATAR_SIZE, GROUP_TOP_PADDING, ROW_PADDING_HORIZONTAL, ROW_PADDING_VERTICAL, TEXT_INDENT } from '@/lib/reading-mode/metrics';
import type { AuthorStoryRing } from '@/lib/view/author-story-ring';
import { initialsOf } from '@/lib/view/conversation';
import { focalSenderOf } from '@/lib/view/focal-sender';
import { hereKeyOf } from '@/lib/view/use-conversation-viewing';
import type { usePresence } from '@/lib/view/use-presence';

import { AuthorAvatar } from './author-avatar';
import { GlyphSvg } from './glyph';
import { THREAD_IDENTITY_GLYPHS } from './glyphs-thread-identity';
import { PersonName } from './person-name';
import { ProtectionNotice } from './protected-content';

/**
 * LE TOMBSTONE PLAT D'UN MESSAGE SUPPRIMÉ (`FocalRow.swift:66-67`) — ni
 * colonne méta, ni geste : un message supprimé n'a jamais de fenêtre à ouvrir.
 *
 * **MAIS EN TÊTE DE SUITE, IL GARDE L'IDENTITÉ DE LA SUITE (#24664).** La
 * rangée plate pose l'avatar et le nom sur la TÊTE du groupe ; un tombstone
 * qui les taisait faisait perdre son auteur à toute la suite dès que son
 * premier message était supprimé — et à un message seul, son auteur tout
 * court. La suppression retire le CONTENU, jamais qui parlait.
 */
export function FocalDeletedRow({
  mode,
  message,
  head,
  isMine,
  group,
  selecting,
  senderStoryRing,
  presence,
}: {
  readonly mode: FlatRowMode;
  readonly message: Message;
  readonly head: boolean;
  readonly isMine: boolean;
  readonly group: boolean;
  /** Mode sélection actif : la gouttière des autres rangées porte une coche, pas un visage. */
  readonly selecting: boolean;
  readonly senderStoryRing: AuthorStoryRing | undefined;
  readonly presence: ReturnType<typeof usePresence>;
}) {
  const sender = head ? focalSenderOf({ message, isMine, group, senderStoryRing }) : null;
  return (
    <div
      data-reading-mode={mode}
      data-message={message.id}
      className="grid"
      style={{
        gridTemplateColumns: `${TEXT_INDENT}px 1fr`,
        paddingInline: ROW_PADDING_HORIZONTAL,
        paddingBlockStart: head ? GROUP_TOP_PADDING : ROW_PADDING_VERTICAL,
        paddingBlockEnd: ROW_PADDING_VERTICAL,
      }}
    >
      {sender === null || selecting ? (
        <div aria-hidden />
      ) : (
        <div className="flex justify-center pt-0.5">
          <AuthorAvatar
            {...(isMine ? {} : { authorId: hereKeyOf(message.sender), sender: message.sender, participant: { id: message.senderId, name: sender.avatarName } })}
            initials={initialsOf(sender.avatarName)}
            color="var(--accent)"
            /* Le cercle exige 28 px (`circle.minAvatar`) : la pastille monte
               au seuil dans sa réserve fixe `AVATAR_FRAME` (#24836), comme la
               tête ordinaire (`focal-row.tsx`). */
            size={Math.max(AVATAR_SIZE, 28)}
            isDirect={!group}
            isSelf={isMine}
            isAnonymous={sender.isAnonymous}
            {...(sender.photo === undefined ? {} : { src: sender.photo })}
            {...(sender.opens
              ? {
                  name: sender.avatarName,
                  ...(sender.handle === undefined ? {} : { profileUsername: sender.handle }),
                  ...(sender.ring === undefined ? {} : { storyRing: sender.ring }),
                }
              : {})}
            presence={presence}
          />
        </div>
      )}
      <div data-row-content>
        {sender === null ? null : (
          <div data-identity className="pb-0.5 flex items-center gap-1.5" style={{ minHeight: AVATAR_FRAME }} aria-hidden>
            {sender.isAnonymous ? (
              <GlyphSvg
                glyph={THREAD_IDENTITY_GLYPHS.maskHappy}
                title={translate(currentInterfaceLanguage(), 'message.anonymous.a11y')}
                className="shrink-0 text-title"
                style={{ width: '0.8em', height: '0.8em', color: 'var(--ios-purple-500)' }}
              />
            ) : null}
            <PersonName
              name={sender.name}
              username={sender.handle}
              {...(isMine ? {} : { participantId: message.senderId })}
              {...(sender.ring === undefined ? {} : { storyRing: sender.ring })}
              redundant
              className={`text-title font-extrabold${sender.tintsName ? ' author-ink' : ''}`}
              style={sender.nameStyle}
            >
              {sender.name}
            </PersonName>
          </div>
        )}
        <ProtectionNotice kind="deleted" surface="row" />
      </div>
    </div>
  );
}
