import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';

import {
  bannedMembersQueryOptions,
  liftConversationBan,
  type BannedMember,
  type MembershipWithheld,
} from '@/lib/api/conversation-banned-members';
import type { ConversationMember } from '@/lib/api/conversation-members';
import type { ConversationsDeps } from '@/lib/api/conversations';
import { manageText, type ConversationManageCatalogKey } from '@/lib/i18n-conversation-manage-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { withheldCauseKey, withheldRetryDelay } from '@/lib/view/membership-withheld';
import { Link } from '@/routes/route-table';

import { MemberAvatar } from './member-avatar';

/**
 * **LES BANNIS D'UNE CONVERSATION, ET LA LEVÉE** (#23697) — le pendant du geste
 * « Lever le bannissement » de `ConversationSettingsView` sur iOS, avec la
 * cause que la passerelle sert quand elle retient l'appartenance
 * (`UnbanWithheldAlert`).
 *
 * La section ne se montre qu'au modérateur (`managementOf(…).liftBans`), et
 * seulement quand il existe au moins un banni : une liste vide n'a rien à dire.
 * La levée est optimiste (`liftConversationBan`) ; un banni de rang égal ou
 * supérieur est listé sans bouton, la passerelle le disant par `canLift`.
 */
const AVATAR = 40;
const ROW_MIN_HEIGHT = 56;

type Notice =
  | { readonly kind: 'lifted' }
  | { readonly kind: 'withheld'; readonly withheld: MembershipWithheld }
  | { readonly kind: 'error'; readonly refused: boolean };

const asMember = (banned: BannedMember): ConversationMember => ({
  id: banned.participantId,
  userId: banned.userId,
  username: banned.username,
  displayName: banned.displayName,
  avatar: banned.avatar,
  role: banned.role,
});

export function ConversationBannedMembersSection({
  conversationId,
  accent,
  deps,
  language,
}: {
  readonly conversationId: string;
  readonly accent: string;
  readonly deps: ConversationsDeps;
  readonly language: InterfaceLanguage;
}) {
  const headingId = useId();
  const queryClient = useQueryClient();
  const query = useQuery(bannedMembersQueryOptions(deps, conversationId));
  const [notice, setNotice] = useState<Notice | null>(null);
  const [lifting, setLifting] = useState<string | null>(null);
  const t = (key: ConversationManageCatalogKey, params?: Readonly<Record<string, string>>) => manageText(language, key, params);

  const lift = async (member: BannedMember) => {
    setLifting(member.participantId);
    setNotice(null);
    const outcome = await liftConversationBan({ deps: { ...deps, queryClient }, conversationId, member });
    setLifting(null);
    if (!outcome.ok) {
      setNotice({ kind: 'error', refused: outcome.reason === 'refused' });
      return;
    }
    setNotice(outcome.withheld === null ? { kind: 'lifted' } : { kind: 'withheld', withheld: outcome.withheld });
  };

  const banned = query.data ?? [];
  if (banned.length === 0 && notice === null) return null;

  return (
    <section aria-labelledby={headingId} className="pb-6" data-conversation-banned-members>
      <h4 id={headingId} className="px-4 pb-2 text-caption font-semibold uppercase" style={{ color: 'var(--color-ios-ink-2)' }}>
        {t('conversationManage.banned.section')}
      </h4>
      <ul className="flex flex-col">
        {banned.map((member) => (
          <li key={member.participantId} data-banned-member={member.participantId} className="flex items-center gap-3 px-4 py-2" style={{ minHeight: ROW_MIN_HEIGHT }}>
            <MemberAvatar member={asMember(member)} accent={accent} size={AVATAR} conversationId={conversationId} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-body font-medium" style={{ color: 'var(--color-ios-ink)' }}>
                {member.displayName}
              </span>
              {member.username === null ? null : (
                <span className="truncate text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
                  @{member.username}
                </span>
              )}
            </span>
            {member.canLift ? (
              <button
                type="button"
                disabled={lifting !== null}
                onClick={() => void lift(member)}
                aria-label={t('conversationManage.banned.lift_named', { name: member.displayName })}
                data-banned-lift={member.participantId}
                className="shrink-0 rounded-chip px-3 font-semibold active:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50"
                style={{ minHeight: 44, color: 'var(--accent)', outlineColor: 'var(--accent)' }}
              >
                {t('conversationManage.banned.lift')}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <div role="status" aria-live="polite" className="px-4 pt-2 text-center text-caption" style={{ color: 'var(--color-ios-ink-2)' }} data-banned-status>
        {notice === null ? null : <NoticeText notice={notice} language={language} t={t} />}
      </div>
    </section>
  );
}

function NoticeText({
  notice,
  language,
  t,
}: {
  readonly notice: Notice;
  readonly language: InterfaceLanguage;
  readonly t: (key: ConversationManageCatalogKey, params?: Readonly<Record<string, string>>) => string;
}) {
  if (notice.kind === 'lifted') return <>{t('conversationManage.banned.lifted')}</>;
  if (notice.kind === 'error') return <>{t(notice.refused ? 'conversationManage.error.refused' : 'conversationManage.error.failed')}</>;
  const { withheld } = notice;
  const key = withheldCauseKey(withheld.code);
  const delay = withheldRetryDelay(language, withheld.retryAfter);
  return (
    <span className="flex flex-col items-center gap-1" data-banned-withheld={withheld.code}>
      <span className="font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
        {t('conversationManage.banned.withheld.title')}
      </span>
      <span>
        {key === null ? withheld.message : t(key)}
        {delay === null ? null : ` ${t('conversationManage.banned.withheld.retry_after', { delay })}`}
      </span>
      {withheld.existingConversationId === undefined ? null : (
        <Link
          to="thread"
          params={{ conversation: withheld.existingConversationId }}
          data-banned-open-conversation
          className="inline-flex items-center rounded-chip px-3 font-semibold active:opacity-60"
          style={{ minHeight: 44, color: 'var(--accent)' }}
        >
          {t('conversationManage.banned.withheld.open_conversation')}
        </Link>
      )}
    </span>
  );
}
