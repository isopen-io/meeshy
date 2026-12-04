import type { QueryClient } from '@tanstack/react-query';

import { appQueryClient } from '@/lib/api/query-client';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useStepsHeadline } from '@/lib/steps/use-steps';

import { StepsGlyph } from './steps-glyph';

/**
 * **LES PAS DU JOUR D'UN SANG DANS L'EN-TÊTE D'UN DIRECT** (#18750, SAN-04) — « 6 400 pas · 4,2 km aujourd'hui » sous
 * son nom, tant que le serveur le sert et que c'est encore son jour. Le glyphe et le texte court sont muets ; un
 * lecteur d'écran entend « Awa a fait 6 400 pas aujourd'hui, 4,2 kilomètres ». « Immobile depuis » est la ligne du
 * mode de déplacement : celle-ci ne le redit pas. Jamais un message de la conversation. `userId` absent (un groupe) :
 * rien.
 */
export function ThreadStepsLine({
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
  const headline = useStepsHeadline(userId, name, language, client);
  if (headline === undefined) return null;
  return (
    <p data-thread-steps="" className="pointer-events-none flex items-center gap-1 text-mini" style={{ color: 'var(--color-ios-ink)' }}>
      <StepsGlyph size={10} />
      <span aria-hidden="true">{headline.text}</span>
      <span className="sr-only">{headline.spoken}</span>
    </p>
  );
}
