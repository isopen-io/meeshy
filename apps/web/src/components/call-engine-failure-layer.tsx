import { useStore } from 'zustand/react';

import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { callEngineFailureStore } from '@/lib/calls/call-engine-failure-store';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

/**
 * **« L'APPEL N'A PAS PU DÉMARRER · RÉESSAYER »** — chunk à part, monté par `call-layer.tsx` quand le moteur d'appel ne
 * s'est pas chargé pour un geste. « Réessayer » rejoue le geste DANS le clic (le son se débloque) ; la couche se retire
 * dès qu'on la touche.
 */
export default function CallEngineFailureLayer() {
  const retry = useStore(callEngineFailureStore, (state) => state.retry);
  if (retry === null) return null;
  const language = currentInterfaceLanguage();
  return (
    <MeeshyGlass
      role="alert"
      density="dense"
      className="fixed inset-x-3 z-[210] mx-auto flex max-w-md items-center gap-3 rounded-card p-3"
      style={{ color: 'var(--color-on-media)', top: 'calc(env(safe-area-inset-top) + 3.75rem)' }}
      data-call-engine-failure=""
    >
      <p className="min-w-0 flex-1 text-body font-semibold">{translate(language, 'call.engine.failed')}</p>
      <button
        type="button"
        onClick={() => {
          callEngineFailureStore.setState({ retry: null });
          retry();
        }}
        className="btn-press min-h-11 rounded-full px-3 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
        data-call-engine-retry=""
      >
        {translate(language, 'call.engine.retry')}
      </button>
    </MeeshyGlass>
  );
}
