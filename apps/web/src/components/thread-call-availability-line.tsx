import type { QueryClient } from '@tanstack/react-query';

import { appQueryClient } from '@/lib/api/query-client';
import { useCallAvailabilityHeadline } from '@/lib/call-availability/use-call-availability';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { CallAvailabilityGlyph } from './call-availability-glyph';

/**
 * **« DISPO POUR UN APPEL » DANS L'EN-TÊTE D'UN DIRECT** (#18743, TEL-07) — « Dispo pour un appel jusqu'à 18:30 » sous le
 * nom de l'Ami, tant que le serveur le sert et que sa fin n'est pas passée. L'action « Appeler » est déjà dans l'en-tête :
 * la ligne ne la redouble pas. Jamais un message de la conversation. `userId` absent (un groupe) : rien.
 */
export function ThreadCallAvailabilityLine({ userId, language, client = appQueryClient }: { readonly userId: string | undefined; readonly language: InterfaceLanguage; readonly client?: QueryClient }) {
  const headline = useCallAvailabilityHeadline(userId, language, client);
  if (headline === undefined) return null;
  return (
    <p data-thread-call-availability="" className="pointer-events-none flex items-center gap-1 text-mini font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
      <span style={{ color: 'var(--color-ok)' }}>
        <CallAvailabilityGlyph size={10} />
      </span>
      {headline}
    </p>
  );
}
