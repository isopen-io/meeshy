import { Glyph } from '@/components/glyph';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

export function StoryUnavailable({
  language,
  online,
  onRetry,
}: {
  readonly language: InterfaceLanguage;
  readonly online: boolean;
  readonly onRetry: () => void;
}) {
  return (
    <div role="alert" className="grid flex-1 content-center justify-items-center gap-4 px-8 text-center">
      <Glyph name="warningCircle" size={38} style={{ color: 'var(--color-on-media-3)' }} />
      <p className="text-title font-bold">{translate(language, online ? 'story.viewer.notFound' : 'common.offline')}</p>
      <p className="text-body" style={{ color: 'var(--color-on-media-3)' }}>
        {translate(language, online ? 'story.viewer.error.body' : 'story.viewer.offline.body')}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="btn-press rounded-full px-5 py-2 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-media"
        style={{ background: 'var(--color-on-media)', color: 'var(--color-media-backdrop)', minHeight: 44 }}
      >
        {translate(language, 'common.retry')}
      </button>
    </div>
  );
}
