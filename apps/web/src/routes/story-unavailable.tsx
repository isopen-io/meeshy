import { Glyph } from '@/components/glyph';
import { MeeshyButton } from '@/components/kit/meeshy-button';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

export function StoryUnavailable({
  language,
  online,
  onRetry,
  retrying = false,
}: {
  readonly language: InterfaceLanguage;
  readonly online: boolean;
  readonly onRetry: () => void;
  readonly retrying?: boolean;
}) {
  return (
    <div role="alert" className="grid flex-1 content-center justify-items-center gap-4 px-8 text-center">
      <Glyph name="warningCircle" size={38} style={{ color: 'var(--color-on-media-3)' }} />
      <p className="text-title font-bold">{translate(language, online ? 'story.viewer.notFound' : 'common.offline')}</p>
      <p className="text-body" style={{ color: 'var(--color-on-media-3)' }}>
        {translate(language, online ? 'story.viewer.error.body' : 'story.viewer.offline.body')}
      </p>
      <MeeshyButton
        title={translate(language, 'common.retry')}
        kind="tinted"
        scheme="dark"
        size={44}
        onPress={onRetry}
        isPending={retrying}
        pendingLabel={translate(language, 'story.viewer.loading')}
      />
    </div>
  );
}
