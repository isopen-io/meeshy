import type { QueryClient } from '@tanstack/react-query';

import { appQueryClient } from '@/lib/api/query-client';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useMotionHeadline } from '@/lib/motion/use-motion';

import { MotionGlyph } from './motion-glyph';

/**
 * **LE MODE DE DÉPLACEMENT DANS L'EN-TÊTE D'UN DIRECT** (#18742, TEL-06) — « À pied depuis 10 min », « En voiture
 * depuis 12 min » sous le nom du Sang, tant que le serveur le sert et qu'il n'a pas expiré. Le glyphe est muet, le
 * texte dit le mode. Un signal n'est JAMAIS un message de la conversation. `userId` absent (un groupe) : rien.
 */
export function ThreadMotionLine({ userId, language, client = appQueryClient }: { readonly userId: string | undefined; readonly language: InterfaceLanguage; readonly client?: QueryClient }) {
  const headline = useMotionHeadline(userId, language, client);
  if (headline === undefined) return null;
  return (
    <p data-thread-motion={headline.mode} className="pointer-events-none flex items-center gap-1 text-mini font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
      <span style={{ color: 'var(--color-ios-ink-2)' }}>
        <MotionGlyph mode={headline.mode} size={10} />
      </span>
      {headline.text}
    </p>
  );
}
