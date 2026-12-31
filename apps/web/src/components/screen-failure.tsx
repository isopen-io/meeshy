import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import type { ScreenFailureProps } from '@/lib/router';
import { ChunkLoadError, retryableChunk } from '@/lib/view/retryable-chunk';

import { OptionalChunk } from './optional-chunk';

/**
 * UN ÉCRAN QUI NE VIENT PAS LE DIT, ET S'EN SORT (#12915) — chunk injoignable
 * (hors ligne, déploiement qui a retiré l'ancien fichier), catalogue absent, ou
 * écran qui lève. Le bloc d'état du kit est un chunk à lui, chargé APRÈS la
 * première peinture par la coquille : la coupure qui retient un écran
 * retiendrait aussi son état d'erreur. S'il n'est pas arrivé, il reste le
 * bouton, dont le nom ne dépend d'aucun catalogue (comme `lib/skip-link.ts`).
 */
const RETRY: Readonly<Record<InterfaceLanguage, string>> = {
  fr: 'Réessayer',
  en: 'Try again',
  es: 'Reintentar',
  pt: 'Tentar de novo',
  de: 'Erneut versuchen',
  it: 'Riprova',
  ar: 'إعادة المحاولة',
};

const drawn = retryableChunk(() => import('./screen-failure-view'));
export const loadScreenFailure = drawn.load;

/* Le même fichier perdu deux fois EN LIGNE a quitté le serveur : seul un
   document neuf en connaît le remplaçant. */
const isGone = (error: unknown): boolean => error instanceof ChunkLoadError && error.attempts > 1 && navigator.onLine;

export function ScreenFailure({ error, retry, reload = () => window.location.reload() }: ScreenFailureProps & { readonly reload?: () => void }) {
  const language = currentInterfaceLanguage();
  const label = RETRY[language];
  const onRetry = isGone(error) ? reload : retry;
  const bare = (
    <div className="grid min-h-[60dvh] place-items-center p-6">
      <button type="button" onClick={onRetry} className="btn-press min-h-11 rounded-full px-6 text-body font-semibold" style={{ background: 'var(--color-ios-brand)', color: 'var(--color-ios-on-brand)' }}>
        {label}
      </button>
    </div>
  );
  return (
    <OptionalChunk fallback={bare} failed={bare}>
      <drawn.View language={language} retryLabel={label} onRetry={onRetry} />
    </OptionalChunk>
  );
}
