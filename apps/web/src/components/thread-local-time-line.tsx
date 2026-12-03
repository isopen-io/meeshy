import type { QueryClient } from '@tanstack/react-query';

import { appQueryClient } from '@/lib/api/query-client';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useLocalTimeHeadline } from '@/lib/local-time/use-local-time';

import { LocalTimeGlyph } from './local-time-glyph';

/**
 * **L'HEURE LOCALE D'UN AMI DANS L'EN-TÊTE D'UN DIRECT** (#18739, TEL-03) — « Il est 3:10 chez Awa » sous son nom,
 * seulement quand son décalage diffère du mien à l'instant (`timeZonesDiffer`). Le glyphe est muet, le texte dit
 * l'heure. Jamais un message de la conversation. `userId` absent (un groupe) : rien.
 */
export function ThreadLocalTimeLine({
  userId,
  name,
  language,
  client = appQueryClient,
  mine,
}: {
  readonly userId: string | undefined;
  readonly name: string;
  readonly language: InterfaceLanguage;
  readonly client?: QueryClient;
  /** Mon fuseau ; par défaut celui du navigateur. */
  readonly mine?: string | null;
}) {
  const headline = useLocalTimeHeadline(userId, name, language, { client, ...(mine === undefined ? {} : { mine }) });
  if (headline === undefined) return null;
  return (
    <p data-thread-local-time="" className="pointer-events-none flex items-center gap-1 text-mini" style={{ color: 'var(--color-ios-ink)' }}>
      <LocalTimeGlyph size={10} />
      {headline}
    </p>
  );
}
