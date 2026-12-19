import { isContentOrigin, originFamily, type ContentOrigin } from '@meeshy/shared/types/content-origin';

import type { Message } from '@/lib/api/types';

export const EXTERNAL_ORIGIN_GLYPH = '⇲';

export const servedOrigin = (raw: unknown): ContentOrigin | null => (isContentOrigin(raw) ? raw : null);

export function carriesExternalOrigin(message: Pick<Message, 'origin' | 'attachments'>): boolean {
  const origins = [message.origin, ...(message.attachments ?? []).map((attachment) => attachment.origin)];
  return origins.some((origin) => originFamily(servedOrigin(origin)) === 'external');
}
