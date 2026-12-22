import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useStore } from 'zustand/react';

import { GlyphSvg } from '@/components/glyph';
import { PROFILE_GLYPHS } from '@/components/glyphs-profile';
import { MeeshyToggleRow } from '@/components/kit/meeshy-toggle-row';
import { Sheet } from '@/components/sheet';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { sharedConversationsQueryOptions } from '@/lib/api/shared-conversations';
import type { Conversation } from '@/lib/api/types';
import { resolveViewer } from '@/lib/api/viewer';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { ProfileConversationsSection } from '@/routes/user-profile-conversations';

/**
 * **CE QUI RESTE D'UNE FICHE BLOQUÉE, EN UNE RANGÉE** (planche `Etat-Bloque`, #21913) — « {n} conversations en
 * commun », « Lecture seule » sous un cadenas, un chevron. Le toucher ouvre la liste ; chaque fil s'y ouvre en
 * lecture seule (miroir `ProfileSharedConversationAccess.readOnly` d'iOS). Rien sans conversation en commun.
 */
export function ProfileBlockedSharedRow({
  language,
  conversations,
  viewerId,
}: {
  readonly language: InterfaceLanguage;
  readonly conversations: readonly Conversation[];
  readonly viewerId: string;
}) {
  const [open, setOpen] = useState(false);
  const count = conversations.length;
  if (count === 0) return null;
  const title = translate(language, count === 1 ? 'userProfile.blocked.sharedOne' : 'userProfile.blocked.shared', { count: String(count) });
  return (
    <>
      <MeeshyToggleRow
        title={title}
        subtitle={translate(language, 'userProfile.blocked.readOnly')}
        subtitleLeading={<GlyphSvg glyph={PROFILE_GLYPHS.lockSimple} size={12} />}
        leading={<GlyphSvg glyph={PROFILE_GLYPHS.chatCircle} size={18} />}
        accessory={{ type: 'chevron' }}
        data={{ 'data-profile-blocked-shared': String(count) }}
        onAction={() => setOpen(true)}
      />
      {open ? (
        <Sheet title={title} bodyAs="div" onClose={() => setOpen(false)}>
          <div data-profile-blocked-shared-list="" className="px-4 pb-8">
            <ProfileConversationsSection language={language} conversations={conversations} viewerId={viewerId} loading={false} failed={false} onRetry={() => undefined} />
          </div>
        </Sheet>
      ) : null}
    </>
  );
}

/** La même lecture que la page, pour l'aperçu d'une fiche bloquée (#21915) : jamais sans compte ni sur soi. */
export function useBlockedSharedConversations({ subjectId, enabled }: { readonly subjectId: string; readonly enabled: boolean }) {
  const session = useStore(sessionStore, (state) => state.session);
  const viewerId = resolveViewer({ source: apiDeps.source, session }).id ?? '';
  const shared = useQuery({ ...sharedConversationsQueryOptions({ ...apiDeps, userId: subjectId }), enabled: enabled && subjectId !== '' }, appQueryClient);
  return { conversations: shared.data ?? [], viewerId };
}
