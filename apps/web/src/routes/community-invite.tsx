import { Sheet } from '@/components/sheet';
import type { CommunitySummary } from '@/lib/api/communities';
import type { CommunityActionDeps } from '@/lib/api/community-actions';
import { translateMembership as t } from '@/lib/i18n-community-membership-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { InviteCandidates, InviteSubmitButton, useInviteChoice } from '@/routes/community-invite-parts';

/**
 * **INVITER DEPUIS LES MEMBRES** (#6376) — la FEUILLE, miroir de celle que
 * `CommunityMembersView` (iOS) présente. Depuis le DÉTAIL, « Inviter » pousse
 * un écran (`community-invite-screen.tsx`, #18318 N5), comme la route iOS.
 * Le choix et la liste sont partagés (`community-invite-parts.tsx`). La
 * feuille se ferme au geste, chacune paraît aussitôt dans les membres, et le
 * bilan se dit chez l'hôte (`onDone`) quand la passerelle a répondu.
 */
export default function CommunityInviteSheet({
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
  const choice = useInviteChoice({ community, deps, language });

  const submit = () => {
    const pending = choice.invite();
    if (pending === null) return;
    onClose();
    void pending.then(onDone);
  };

  return (
    <Sheet
      title={t(language, 'community.invite.title')}
      searchLabel={t(language, 'community.invite.search')}
      searchPlaceholder={t(language, 'community.invite.search')}
      search={choice.query}
      onSearchChange={choice.setQuery}
      dialogData={{ 'data-community-invite': community.id }}
      onClose={onClose}
      accessory={<InviteSubmitButton choice={choice} onSubmit={submit} />}
    >
      <InviteCandidates choice={choice} language={language} />
    </Sheet>
  );
}
