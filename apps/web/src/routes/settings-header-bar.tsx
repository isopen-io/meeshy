import { CHROME_ACTION_HIT_CLASS, ChromeActionDisc } from '@/components/chrome-action';
import { Glyph } from '@/components/glyph';
import { SECTION_INK } from '@/components/grouped-section';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { Link } from '@/routes/route-table';

export const SETTINGS_HEADER_HEIGHT = 64;

export function SettingsHeaderBar({
  language,
  back = 'list',
  title,
}: {
  readonly language: InterfaceLanguage;
  /** Un volet ramène aux réglages ; l'accueil, aux conversations. */
  readonly back?: 'list' | 'settings';
  readonly title?: string;
}) {
  return (
    <header className="flex shrink-0 items-center gap-1 px-2" style={{ height: SETTINGS_HEADER_HEIGHT }}>
      <Link
        to={back}
        aria-label={translate(language, 'pending.back')}
        className={`${CHROME_ACTION_HIT_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <ChromeActionDisc>
          <Glyph name="caretLeft" size={16} className="rtl:-scale-x-100" />
        </ChromeActionDisc>
      </Link>
      <h1 className="min-w-0 flex-1 truncate text-body font-semibold" style={{ color: SECTION_INK }}>
        {title ?? translate(language, 'settings.title')}
      </h1>
    </header>
  );
}
