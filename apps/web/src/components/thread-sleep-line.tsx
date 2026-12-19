import type { QueryClient } from '@tanstack/react-query';

import { appQueryClient } from '@/lib/api/query-client';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useSleepHeadline } from '@/lib/sleep/use-sleep';

import { SleepGlyph } from './sleep-glyph';

/**
 * **LE SOMMEIL DANS L'EN-TÊTE D'UN DIRECT** (#18740, TEL-04) — « Dort depuis 23:40 » ou « Réveillé·e depuis 7:05 »
 * sous le nom du Proche, tant que le serveur le sert et qu'il n'a pas expiré. Le glyphe est muet, le texte dit l'état.
 * Un signal n'est JAMAIS un message de la conversation. `userId` absent (un groupe) : rien.
 */
export function ThreadSleepLine({ userId, language, client = appQueryClient }: { readonly userId: string | undefined; readonly language: InterfaceLanguage; readonly client?: QueryClient }) {
  const headline = useSleepHeadline(userId, language, client);
  if (headline === undefined) return null;
  return (
    <p data-thread-sleep={headline.awake ? 'awake' : 'asleep'} className="pointer-events-none flex items-center gap-1 text-mini font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
      <span style={{ color: 'var(--color-ios-ink-2)' }}>
        <SleepGlyph awake={headline.awake} size={10} />
      </span>
      {headline.text}
    </p>
  );
}
