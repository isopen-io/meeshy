import { useCallback, useState } from 'react';

import { Sheet } from '@/components/sheet';
import { MeeshyButton } from '@/components/kit/meeshy-button';
import { SECTION_CARD_STYLE } from '@/components/grouped-section';
import { performEmailInvitation, type EmailInvitationOutcome } from '@/lib/api/invitations';
import type { FriendRequestsDeps } from '@/lib/api/friend-requests';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { success } from '@/lib/view/haptics';
import type { AnnouncementTone } from '@/lib/view/use-live-announcer';
import { AFFILIATE_TINT } from '@/routes/link-families-parts';
import { Field } from '@/routes/link-family-form';

const FAILURE = {
  conflict: 'discover.invite.conflict',
  offline: 'discover.invite.offline',
  error: 'discover.invite.error',
} as const;

export function AffiliateInviteSheet({
  language,
  deps,
  onAnnounce,
  onClose,
}: {
  readonly language: InterfaceLanguage;
  readonly deps: FriendRequestsDeps & { readonly isOnline: () => boolean };
  readonly onAnnounce: (text: string, tone: AnnouncementTone) => void;
  readonly onClose: () => void;
}) {
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<EmailInvitationOutcome | null>(null);

  const submit = useCallback(() => {
    if (sending) return;
    const address = email.trim();
    setSending(true);
    void performEmailInvitation({ email: address, deps }).then((result) => {
      setSending(false);
      setOutcome(result);
      if (result === 'invalid') return;
      if (result === 'sent') {
        success();
        onAnnounce(translate(language, 'discover.invite.sent', { email: address }), 'neutral');
        onClose();
        return;
      }
      onAnnounce(translate(language, FAILURE[result]), 'error');
    });
  }, [deps, email, language, onAnnounce, onClose, sending]);

  return (
    <Sheet title={translate(language, 'discover.invite.title')} presentation="centered" bodyAs="div" dialogData={{ 'data-affiliate-invite-sheet': '' }} onClose={onClose}>
      <form
        noValidate
        className="grid gap-3 px-4 pb-4 pt-1"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="overflow-hidden rounded-card" style={SECTION_CARD_STYLE}>
          <Field
            id="affiliate-invite-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            dir="ltr"
            label={translate(language, 'discover.invite.placeholder')}
            placeholder={translate(language, 'discover.invite.placeholder')}
            value={email}
            error={outcome === 'invalid' ? translate(language, 'discover.invite.invalid') : null}
            onChange={(value) => {
              setEmail(value);
              setOutcome(null);
            }}
          />
        </div>
        <MeeshyButton
          kind="primary"
          width="fill"
          tint={AFFILIATE_TINT}
          title={translate(language, 'discover.invite.send')}
          pendingLabel={translate(language, 'discover.invite.sending')}
          isPending={sending}
          disabled={email.trim() === ''}
          onPress={submit}
          data={{ 'data-affiliate-invite-send': '' }}
        />
      </form>
    </Sheet>
  );
}
