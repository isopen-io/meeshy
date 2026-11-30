import type { QueryClient } from '@tanstack/react-query';
import { memo } from 'react';

import type { BloodDistanceBucket } from '@meeshy/shared/types/blood-distance';

import { appQueryClient } from '@/lib/api/query-client';
import { useBloodDistanceHeadline } from '@/lib/blood-distance/use-blood-distance';
import { translateDistance } from '@/lib/i18n-distance-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { DistanceGlyph } from './distance-glyph';
import { GroupedSection, SECTION_INK, SECTION_INK_2 } from './grouped-section';

/**
 * **LA DISTANCE D'UN SANG DANS LA FICHE ET LE PROFIL** (#18752, PRX-01) — même forme que le détail du mode de
 * déplacement (`motion-panel.tsx`, #18742), SANS réglage : la distance se coupe par les réglages de la position du
 * Sang (fantôme, retrait du partage, coupure de réception), aucun interrupteur ne la double.
 *
 * Le détail (« à 3,2 km », « tout près ») n'existe que pendant un état servi et non expiré ; un lecteur d'écran entend
 * « Awa est à 3,2 kilomètres ». Ni état, ni rien.
 */

type PanelDeps = { readonly client?: QueryClient };

export const DistanceDetailCard = memo(function DistanceDetailCard({ text, spoken, bucket }: { readonly text: string; readonly spoken: string; readonly bucket: BloodDistanceBucket }) {
  return (
    <div data-distance-detail={bucket} role="group" aria-label={spoken} className="flex items-center gap-3 px-3 py-3" style={{ minHeight: 44 }}>
      <span aria-hidden="true" style={{ color: SECTION_INK_2 }}>
        <DistanceGlyph size={24} />
      </span>
      <span aria-hidden="true" className="text-body font-semibold" style={{ color: SECTION_INK }}>
        {text}
      </span>
    </div>
  );
});

/** La section « Distance » de la fiche d'un DIRECT : l'état servi, ou rien. */
export function ConversationDistanceSection({
  userId,
  name,
  language,
  client = appQueryClient,
}: { readonly userId: string; readonly name: string; readonly language: InterfaceLanguage } & PanelDeps) {
  const headline = useBloodDistanceHeadline(userId, name, language, client);
  if (headline === undefined) return null;
  return (
    <div className="px-4 pb-6" data-conversation-distance="">
      <GroupedSection id="conversation-distance" title={translateDistance(language, 'distance.title')} icon={<DistanceGlyph size={18} />}>
        <DistanceDetailCard {...headline} />
      </GroupedSection>
    </div>
  );
}

/** La rangée « Distance » du PROFIL d'un Sang : l'état servi, ou rien. */
export function ProfileDistanceRow({
  language,
  person,
  client = appQueryClient,
}: {
  readonly language: InterfaceLanguage;
  readonly person: { readonly id: string; readonly username: string; readonly displayName?: string | null };
} & PanelDeps) {
  const headline = useBloodDistanceHeadline(person.id, person.displayName ?? person.username, language, client);
  if (headline === undefined) return null;
  return (
    <div data-profile-distance="" className="grid gap-1 rounded-card" style={{ backgroundColor: 'var(--color-ios-card)' }}>
      <DistanceDetailCard {...headline} />
    </div>
  );
}
