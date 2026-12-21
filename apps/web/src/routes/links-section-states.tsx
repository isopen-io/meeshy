import '@/styles/link-page-motion.css';
import type { ReactNode } from 'react';

import { Glyph } from '@/components/glyph';
import { MeeshyButton } from '@/components/kit/meeshy-button';
import { MeeshySkeleton } from '@/components/kit/meeshy-skeleton';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

const CARD_RADIUS = 14;

/** Une section de mesures dans ses trois temps : squelette à la première lecture, échec avec « Réessayer », puis le contenu, entré en fondu une seule fois. */
export function LinksSectionStates({
  language,
  name,
  isPending,
  isError,
  hasData,
  aspect = 2.4,
  errorTitle,
  retrying = false,
  onRetry,
  children,
}: {
  readonly language: InterfaceLanguage;
  readonly name: string;
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly hasData: boolean;
  readonly aspect?: number;
  readonly errorTitle?: string;
  readonly retrying?: boolean;
  readonly onRetry: () => void;
  readonly children: ReactNode;
}) {
  if (hasData) {
    return (
      <div data-links-section={name} className="link-fade-in grid gap-3.5">
        {children}
      </div>
    );
  }
  if (isError) {
    return (
      <div role="alert" data-links-section={name} data-links-section-error="" className="flex items-center gap-3 rounded-card px-4 py-3" style={{ backgroundColor: 'var(--color-ios-card)' }}>
        <span aria-hidden="true" style={{ color: 'var(--color-error)' }}>
          <Glyph name="warningCircle" size={20} />
        </span>
        <span className="min-w-0 flex-1 text-caption font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
          {errorTitle ?? translate(language, 'links.error.title')}
        </span>
        <MeeshyButton kind="outline" size={44} title={translate(language, 'links.retry')} isPending={retrying} onPress={onRetry} data={{ 'data-links-section-retry': '' }} />
      </div>
    );
  }
  if (!isPending) return null;
  return (
    <div data-links-section={name} data-links-section-loading="" aria-busy="true">
      <MeeshySkeleton shape={{ kind: 'card', aspect, radius: CARD_RADIUS }} />
    </div>
  );
}
