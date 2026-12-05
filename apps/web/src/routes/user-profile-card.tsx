import { MeeshyButton } from '@/components/kit/meeshy-button';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { GlyphSvg } from '@/components/glyph';
import { FEED_GLYPHS } from '@/components/glyphs-feed';
import { LINKS_GLYPHS } from '@/components/glyphs-links';
import { profileShareUrl } from '@/lib/feed/share-url';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { copyPlainText } from '@/lib/view/copy-text';

const canShareOut = (): boolean => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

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
  const url = profileShareUrl(username);
  const copy = () =>
    void copyPlainText(url).then((outcome) =>
      onCopied(translate(language, outcome === 'copied' ? 'userProfile.relation.links.copied' : 'userProfile.relation.links.copyFailed'), outcome === 'copied' ? 'neutral' : 'error'),
    );
  const shareOut = () => void navigator.share({ title: name, url }).catch(() => undefined);
  return (
    <section data-profile-card="" className="grid gap-2">
      <MeeshySectionHeader title={translate(language, 'userProfile.relation.links.card')} level={2} />
      {onSend === undefined ? null : (
        <MeeshyButton
          title={translate(language, 'userProfile.relation.links.send')}
          glyph={<GlyphSvg glyph={FEED_GLYPHS.shareNetwork} size={18} />}
          kind="tinted"
          width="fill"
          onPress={onSend}
          data={{ 'data-profile-card-send': '' }}
        />
      )}
      <MeeshyButton
        title={translate(language, 'userProfile.relation.links.copy')}
        glyph={<GlyphSvg glyph={LINKS_GLYPHS.copy} size={18} />}
        kind="tinted"
        width="fill"
        onPress={copy}
        data={{ 'data-profile-card-copy': '' }}
      />
      {canShareOut() ? (
        <MeeshyButton
          title={translate(language, 'userProfile.relation.links.shareOut')}
          glyph={<GlyphSvg glyph={LINKS_GLYPHS.export} size={18} />}
          kind="tinted"
          width="fill"
          onPress={shareOut}
          data={{ 'data-profile-card-share-out': '' }}
        />
      ) : null}
    </section>
  );
}
