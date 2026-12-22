import type { ReactNode } from 'react';

import { CHROME_ACTION_HIT_CLASS, ChromeActionDisc } from '@/components/chrome-action';
import { Glyph } from '@/components/glyph';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { returnToOrigin } from '@/lib/view/header-back';
import { Link } from '@/routes/route-table';

const HEADER_HEIGHT = 64;

export function PushedScreenHeader({
  to,
  title,
  trailing,
}: {
  readonly to: 'profile' | 'discover';
  readonly title: string;
  readonly trailing?: ReactNode;
}) {
  const language = currentInterfaceLanguage();
  return (
    <header className="flex shrink-0 items-center gap-2 px-3" style={{ height: HEADER_HEIGHT }}>
      <Link
        to={to}
        replace
        onClick={returnToOrigin}
        aria-label={translate(language, 'common.back')}
        className={`${CHROME_ACTION_HIT_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <ChromeActionDisc>
          <Glyph name="caretLeft" size={16} className="rtl:-scale-x-100" />
        </ChromeActionDisc>
      </Link>
      <h1 className="min-w-0 flex-1 truncate text-screen font-bold" style={{ color: 'var(--color-ios-ink)' }}>
        {title}
      </h1>
      {trailing}
    </header>
  );
}
