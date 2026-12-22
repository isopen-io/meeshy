import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';

import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { MeeshyToggleRow } from '@/components/kit/meeshy-toggle-row';
import { GlyphSvg } from '@/components/glyph';
import { FEED_GLYPHS } from '@/components/glyphs-feed';
import { LINKS_GLYPHS } from '@/components/glyphs-links';
import { profileShareUrl } from '@/lib/feed/share-url';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { copyPlainText } from '@/lib/view/copy-text';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { preloadable } from '@/lib/view/preloadable';
import type { LinksCodeSheet } from '@/routes/links-code-sheet';
import { ProfileNewsNotifyRow, type ProfileNewsNotifyProps } from '@/routes/user-profile-news-notify';

const CODE_SHEET = preloadable<ComponentProps<typeof LinksCodeSheet>>(() => import('@/routes/links-code-sheet').then((module) => ({ default: module.LinksCodeSheet })));

const canShareOut = (): boolean => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

const withoutScheme = (url: string): string => url.replace(/^https?:\/\//u, '');

type CardRow = 'send' | 'share-out' | 'copy' | 'qr';

type CardWording = { readonly card: InterfaceCatalogKey; readonly send: InterfaceCatalogKey; readonly copy: InterfaceCatalogKey; readonly qr: InterfaceCatalogKey };

const THEIRS: CardWording = { card: 'userProfile.relation.links.card', send: 'userProfile.relation.links.send', copy: 'userProfile.relation.links.copy', qr: 'userProfile.relation.links.qr' };
const MINE: CardWording = { card: 'userProfile.self.card', send: 'userProfile.self.send', copy: 'userProfile.self.copy', qr: 'userProfile.self.qr' };

const prepareCodeSheet = (language: InterfaceLanguage): Promise<unknown> => Promise.all([CODE_SHEET.preload(), loadLinkFamiliesCatalog(language)]);

const copyProfileLink =
  (language: InterfaceLanguage, url: string, onCopied: (message: string, tone: 'neutral' | 'error') => void) =>
  (): void =>
    void copyPlainText(url).then((outcome) =>
      onCopied(translate(language, outcome === 'copied' ? 'userProfile.relation.links.copied' : 'userProfile.relation.links.copyFailed'), outcome === 'copied' ? 'neutral' : 'error'),
    );

export function ProfileCopyLinkRow({
  language,
  username,
  onCopied,
  before = null,
}: {
  readonly language: InterfaceLanguage;
  readonly username: string;
  readonly onCopied: (message: string, tone: 'neutral' | 'error') => void;
  /** Une rangée posée AVANT dans le même verre (la synthèse des conversations en commun d'une fiche bloquée, #21913). */
  readonly before?: ReactNode;
}) {
  const url = profileShareUrl(username);
  return (
    <MeeshyGlass tone="theme" className="grid overflow-hidden rounded-card">
      {before}
      <MeeshyToggleRow
        showsDivider={before !== null && before !== false}
        title={translate(language, THEIRS.copy)}
        subtitle={withoutScheme(url)}
        leading={<GlyphSvg glyph={LINKS_GLYPHS.copy} size={18} />}
        data={{ 'data-profile-card-copy': '' }}
        onAction={copyProfileLink(language, url, onCopied)}
      />
    </MeeshyGlass>
  );
}

export function ProfileCardSection({
  language,
  username,
  name,
  onSend,
  onCopied,
  own = false,
  prepareCode = prepareCodeSheet,
  newsNotify,
}: {
  readonly language: InterfaceLanguage;
  readonly username: string;
  readonly name: string;
  readonly onSend: (() => void) | undefined;
  readonly onCopied: (message: string, tone: 'neutral' | 'error') => void;
  readonly own?: boolean;
  readonly prepareCode?: (language: InterfaceLanguage) => Promise<unknown>;
  /** « Notifications de ses nouveautés » (#23368) : sur la fiche d'un autre, connecté, après « Son QR » comme iOS. */
  readonly newsNotify?: Pick<ProfileNewsNotifyProps, 'userId' | 'deps'> | undefined;
}) {
  const [showsCode, setShowsCode] = useState(false);
  const [opening, setOpening] = useState(false);
  const wording = own ? MINE : THEIRS;
  useEffect(() => {
    void prepareCode(language).catch(() => undefined);
  }, [prepareCode, language]);
  const url = profileShareUrl(username);
  const copy = copyProfileLink(language, url, onCopied);
  const openCode = () => {
    if (opening) return;
    setOpening(true);
    void prepareCode(language).then(
      () => {
        setOpening(false);
        setShowsCode(true);
      },
      () => {
        setOpening(false);
        onCopied(translate(language, 'userProfile.relation.links.qrFailed'), 'error');
      },
    );
  };
  const shareOut = () => void navigator.share({ title: name, url }).catch(() => undefined);
  const rows: readonly CardRow[] = [...(onSend === undefined ? [] : (['send'] as const)), ...(canShareOut() ? (['share-out'] as const) : []), 'copy', 'qr'];
  const rowOf = (row: CardRow, index: number) => {
    const common = { showsDivider: index > 0, data: { [`data-profile-card-${row}`]: '' } } as const;
    if (row === 'send' && onSend !== undefined)
      return <MeeshyToggleRow key={row} {...common} title={translate(language, wording.send)} leading={<GlyphSvg glyph={FEED_GLYPHS.shareNetwork} size={18} />} accessory={{ type: 'chevron' }} onAction={onSend} />;
    if (row === 'share-out')
      return <MeeshyToggleRow key={row} {...common} title={translate(language, 'userProfile.relation.links.shareOut')} leading={<GlyphSvg glyph={LINKS_GLYPHS.export} size={18} />} accessory={{ type: 'chevron' }} onAction={shareOut} />;
    if (row === 'copy')
      return <MeeshyToggleRow key={row} {...common} title={translate(language, wording.copy)} subtitle={withoutScheme(url)} leading={<GlyphSvg glyph={LINKS_GLYPHS.copy} size={18} />} onAction={copy} />;
    return (
      <MeeshyToggleRow
        key={row}
        {...common}
        title={translate(language, wording.qr)}
        leading={<GlyphSvg glyph={LINKS_GLYPHS.qrCode} size={18} />}
        accessory={opening ? { type: 'none' } : { type: 'chevron' }}
        trailing={opening ? <MeeshyProgressRing progress={null} label={null} diameter={16} tint={{ solid: 'currentColor' }} /> : null}
        onAction={openCode}
      />
    );
  };
  return (
    <section data-profile-card="" className="grid gap-2">
      <MeeshySectionHeader title={translate(language, wording.card)} level={2} />
      <MeeshyGlass tone="theme" className="grid overflow-hidden rounded-card">
        {rows.map(rowOf)}
        {own || newsNotify === undefined ? null : (
          <ProfileNewsNotifyRow language={language} userId={newsNotify.userId} showsDivider onNotice={(message) => onCopied(message, 'error')} {...(newsNotify.deps === undefined ? {} : { deps: newsNotify.deps })} />
        )}
      </MeeshyGlass>
      {showsCode ? <CODE_SHEET.Component language={language} url={url} onClose={() => setShowsCode(false)} /> : null}
    </section>
  );
}
