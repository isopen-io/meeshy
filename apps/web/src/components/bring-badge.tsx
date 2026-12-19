import '@/styles/bring-badge.css';
import type { BringAvailabilityView } from '@/lib/bring/bring-api';
import { bringBadgeText, bringRemainingBadge } from '@/lib/bring/bring-remaining-badge';
import type { InterfaceLanguage } from '@/lib/interface-language';

export function BringBadge({ language, availability, surface = 'plain' }: { readonly language: InterfaceLanguage; readonly availability: BringAvailabilityView | null; readonly surface?: 'plain' | 'on-danger' }) {
  const text = bringBadgeText(language, bringRemainingBadge(availability));
  if (text === null) return null;
  return (
    <span aria-hidden="true" data-bring-badge={surface} className="bring-badge">
      {text}
    </span>
  );
}
