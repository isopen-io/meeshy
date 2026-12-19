import type { QueryClient } from '@tanstack/react-query';

import { appQueryClient } from '@/lib/api/query-client';
import { useBloodDistanceHeadline } from '@/lib/blood-distance/use-blood-distance';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { DistanceGlyph } from './distance-glyph';

/**
 * **LA DISTANCE D'UN SANG DANS L'EN-TÊTE D'UN DIRECT** (#18752, PRX-01) — « à 3,2 km », « tout près » sous son nom,
 * tant que le serveur la sert et qu'elle n'a pas expiré. Le glyphe et le texte court sont muets ; un lecteur d'écran
 * entend « Awa est à 3,2 kilomètres ». Jamais un message de la conversation. `userId` absent (un groupe) : rien.
 */
export function ThreadDistanceLine({
  userId,
  name,
  language,
  client = appQueryClient,
}: {
  readonly userId: string | undefined;
  readonly name: string;
  readonly language: InterfaceLanguage;
  readonly client?: QueryClient;
}) {
  const headline = useBloodDistanceHeadline(userId, name, language, client);
  if (headline === undefined) return null;
  return (
    <p data-thread-distance={headline.bucket} className="pointer-events-none flex items-center gap-1 text-mini" style={{ color: 'var(--color-ios-ink)' }}>
      <DistanceGlyph size={10} />
      <span aria-hidden="true">{headline.text}</span>
      <span className="sr-only">{headline.spoken}</span>
    </p>
  );
}
