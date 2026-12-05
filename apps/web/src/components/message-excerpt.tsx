import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import type { StarredExcerpt } from '@/lib/view/starred-row';

import { Glyph } from './glyph';

const MEDIA_LABEL = {
  image: 'starred.messages.media.image',
  video: 'starred.messages.media.video',
  audio: 'starred.messages.media.audio',
  file: 'starred.messages.media.file',
} as const;

const MEDIA_GLYPH = { image: 'image', video: 'image', audio: 'microphone', file: 'file' } as const;

export function MessageExcerpt({
  excerpt,
  marker,
  lines,
}: {
  readonly excerpt: StarredExcerpt;
  readonly marker: `data-${string}`;
  readonly lines: 2 | 4;
}) {
  const language = currentInterfaceLanguage();
  if (excerpt.kind === 'text') {
    return (
      <span {...{ [marker]: 'text' }} lang={excerpt.language} className={`${lines === 2 ? 'line-clamp-2' : 'line-clamp-4'} whitespace-pre-line break-words text-body`}>
        {excerpt.text}
      </span>
    );
  }
  if (excerpt.kind === 'protected') {
    return (
      <span {...{ [marker]: 'protected' }} className="flex items-center gap-1.5 text-body italic" style={{ color: 'var(--color-ios-ink-2)' }}>
        <Glyph name="lock" size={14} />
        {translate(language, 'starred.messages.protected')}
      </span>
    );
  }
  if (excerpt.kind === 'media') {
    return (
      <span {...{ [marker]: 'media' }} className="flex items-center gap-1.5 text-body" style={{ color: 'var(--color-ios-ink-2)' }}>
        <Glyph name={MEDIA_GLYPH[excerpt.media]} size={14} />
        {translate(language, MEDIA_LABEL[excerpt.media])}
        {excerpt.extra > 0 ? <span className="font-semibold">{`+${excerpt.extra}`}</span> : null}
      </span>
    );
  }
  return (
    <span {...{ [marker]: 'empty' }} className="text-body italic" style={{ color: 'var(--color-ios-ink-2)' }}>
      {translate(language, 'starred.messages.noText')}
    </span>
  );
}
