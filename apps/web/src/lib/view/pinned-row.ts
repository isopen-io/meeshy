import { isListProtected } from '@/lib/api/list-preview';
import { served } from '@/lib/api/prism';
import type { Message } from '@/lib/api/types';

import { kindOf } from './message';
import type { StarredExcerpt } from './starred-row';

export type PinnedRowModel = {
  readonly messageId: string;
  readonly author: string | null;
  readonly excerpt: StarredExcerpt;
};

const nonBlank = (value: string | null | undefined): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null);

function excerptOf(message: Message, preferredLanguages: readonly string[], now: Date): StarredExcerpt {
  if (isListProtected(message, now)) return { kind: 'protected' };
  const resolved = served({
    preferredLanguages,
    originalLanguage: message.originalLanguage,
    translations: message.translations,
    original: message.content ?? '',
  });
  if (resolved.text.trim() !== '') return { kind: 'text', text: resolved.text, language: resolved.language };
  const [first, ...rest] = message.attachments ?? [];
  if (first === undefined) return { kind: 'empty' };
  return { kind: 'media', media: kindOf(first), extra: rest.length };
}

export function pinnedRowModel(message: Message, context: { readonly preferredLanguages: readonly string[]; readonly now: Date }): PinnedRowModel {
  return {
    messageId: message.id,
    author: nonBlank(message.sender?.displayName) ?? nonBlank(message.sender?.user?.username),
    excerpt: excerptOf(message, context.preferredLanguages, context.now),
  };
}
