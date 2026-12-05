import { layerMotion, useLayerPresence } from '@/lib/view/dialog-exit';

type AnnounceData = 'data-settings-notice' | 'data-sessions-announce' | 'data-e2ee-devices-announce';

const PILL_STYLE = { color: 'var(--color-ios-surface)', backgroundColor: 'var(--color-ios-ink)' } as const;

/**
 * **L'ANNONCE FLOTTANTE DES RÉGLAGES** (#21807) — la région `role="status"`
 * reste montée pour que le lecteur d'écran l'entende ; la pastille entre et
 * sort en fondu (`useLayerPresence`), au lieu de paraître et de disparaître
 * d'un coup. Les réglages, la Sécurité et « Mes appareils chiffrés » la
 * partagent.
 */
export function SettingsAnnounce({ text, data }: { readonly text: string; readonly data: AnnounceData }) {
  const shown = useLayerPresence(text === '' ? null : text);
  return (
    <div role="status" aria-live="polite" {...{ [data]: '' }} className="pointer-events-none fixed inset-x-4 bottom-6 mx-auto flex max-w-sm justify-center">
      {shown.value === null ? null : (
        <span {...layerMotion(shown.leaving, PILL_STYLE)} className="rounded-chip px-4 py-2.5 text-center text-caption font-semibold">
          {shown.value}
        </span>
      )}
    </div>
  );
}
