import type { QueryClient } from '@tanstack/react-query';

import { appQueryClient } from '@/lib/api/query-client';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useUnwellHeadline } from '@/lib/unwell/use-unwell';

import { UnwellGlyph } from './unwell-glyph';

/**
 * **« NE SE SENT PAS BIEN » DANS L'EN-TÊTE D'UN DIRECT** (#18749, SAN-02) — « Ne se sent pas bien depuis 14:10 » sous
 * le nom du Sang, tant que le serveur le sert et qu'il n'a pas expiré. L'appel est déjà dans l'en-tête, l'écriture
 * sous lui : la ligne ne les redouble pas. Un signal n'est JAMAIS un message de la conversation. `userId` absent (un
 * groupe) : rien.
 */
export function ThreadUnwellLine({ userId, language, client = appQueryClient }: { readonly userId: string | undefined; readonly language: InterfaceLanguage; readonly client?: QueryClient }) {
  const headline = useUnwellHeadline(userId, language, client);
  if (headline === undefined) return null;
  return (
    <p data-thread-unwell="" className="pointer-events-none flex items-center gap-1 text-mini font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
      <span style={{ color: 'var(--color-warn)' }}>
        <UnwellGlyph size={10} />
      </span>
      {headline}
    </p>
  );
}
