import { useState } from 'react';
import type { ComponentProps } from 'react';

import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { MeeshyToggleRow } from '@/components/kit/meeshy-toggle-row';
import { GlyphSvg } from '@/components/glyph';
import { FEED_GLYPHS } from '@/components/glyphs-feed';
import { LINKS_GLYPHS } from '@/components/glyphs-links';
import { profileShareUrl } from '@/lib/feed/share-url';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { copyPlainText } from '@/lib/view/copy-text';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { preloadable } from '@/lib/view/preloadable';
import type { LinksCodeSheet } from '@/routes/links-code-sheet';

const CODE_SHEET = preloadable<ComponentProps<typeof LinksCodeSheet>>(() => import('@/routes/links-code-sheet').then((module) => ({ default: module.LinksCodeSheet })));

const canShareOut = (): boolean => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

const withoutScheme = (url: string): string => url.replace(/^https?:\/\//u, '');

type CardRow = 'send' | 'share-out' | 'copy' | 'qr';

export function ProfileCardSection({
  language,
  username,
  name,
  onSend,
  onCopied,
}: {
  readonly language: InterfaceLanguage;
  readonly username: string;
  readonly name: string;
  readonly onSend: (() => void) | undefined;
  readonly onCopied: (message: string, tone: 'neutral' | 'error') => void;
}) {
  const [showsCode, setShowsCode] = useState(false);
  const url = profileShareUrl(username);
  const copy = () =>
    void copyPlainText(url).then((outcome) =>
      onCopied(translate(language, outcome === 'copied' ? 'userProfile.relation.links.copied' : 'userProfile.relation.links.copyFailed'), outcome === 'copied' ? 'neutral' : 'error'),
    );
  const openCode = () => void Promise.all([CODE_SHEET.preload(), loadLinkFamiliesCatalog(language)]).then(() => setShowsCode(true), () => undefined);
  const shareOut = () => void navigator.share({ title: name, url }).catch(() => undefined);
  const rows: readonly CardRow[] = [...(onSend === undefined ? [] : (['send'] as const)), ...(canShareOut() ? (['share-out'] as const) : []), 'copy', 'qr'];
  const rowOf = (row: CardRow, index: number) => {
    const common = { showsDivider: index > 0, data: { [`data-profile-card-${row}`]: '' } } as const;
    if (row === 'send' && onSend !== undefined)
      return <MeeshyToggleRow key={row} {...common} title={translate(language, 'userProfile.relation.links.send')} leading={<GlyphSvg glyph={FEED_GLYPHS.shareNetwork} size={18} />} accessory={{ type: 'chevron' }} onAction={onSend} />;
    if (row === 'share-out')
      return <MeeshyToggleRow key={row} {...common} title={translate(language, 'userProfile.relation.links.shareOut')} leading={<GlyphSvg glyph={LINKS_GLYPHS.export} size={18} />} accessory={{ type: 'chevron' }} onAction={shareOut} />;
    if (row === 'copy')
      return <MeeshyToggleRow key={row} {...common} title={translate(language, 'userProfile.relation.links.copy')} subtitle={withoutScheme(url)} leading={<GlyphSvg glyph={LINKS_GLYPHS.copy} size={18} />} onAction={copy} />;
    return <MeeshyToggleRow key={row} {...common} title={translate(language, 'userProfile.relation.links.qr')} leading={<GlyphSvg glyph={LINKS_GLYPHS.qrCode} size={18} />} accessory={{ type: 'chevron' }} onAction={openCode} />;
  };
  return (
    <section data-profile-card="" className="grid gap-2">
      <MeeshySectionHeader title={translate(language, 'userProfile.relation.links.card')} level={2} />
      <MeeshyGlass tone="theme" className="grid overflow-hidden rounded-card">
        {rows.map(rowOf)}
      </MeeshyGlass>
      {showsCode ? <CODE_SHEET.Component language={language} url={url} onClose={() => setShowsCode(false)} /> : null}
    </section>
  );
}
