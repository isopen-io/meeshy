import { useId } from 'react';

import { GlyphSvg } from '@/components/glyph';
import { CALL_SCREEN_GLYPHS } from '@/components/glyphs-call-screen';
import { callActions } from '@/lib/calls/call-actions';
import { INITIAL_PREVIEW_CONSENT } from '@/lib/calls/call-preview-consent';
import type { ActiveCall } from '@/lib/calls/call-store';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

const TOGGLE_PRESS = 'glass-call-disc call-press flex min-h-11 items-center gap-2 rounded-full px-4 text-mini font-semibold';

/**
 * **CE QUE L'APPELÉ VOIT ET ENTEND AVANT DE DÉCROCHER** (#8796) — les deux boutons de l'appelant
 * pendant que ça sonne, miroir d'iOS `CallPreviewOutgoingControls` : « Micro avant le décroché » et,
 * sur un appel vidéo, « Caméra avant le décroché », chacun avec l'indice d'iOS qui nomme le
 * correspondant. Le choix est retenu pour ce correspondant. Les boutons se posent sur un disque tracé
 * (`glass-call-disc`, sans flou à eux) : le verre flouté est au kit, que son cliquet garde (#18412).
 */
export function CallPreviewConsentToggles({ call, language }: { readonly call: ActiveCall; readonly language: InterfaceLanguage }) {
  const micHint = useId();
  const cameraHint = useId();
  if (call.isGroup) return null;
  const consent = call.previewConsent ?? INITIAL_PREVIEW_CONSENT;
  const name = { name: call.title };
  return (
    <div className="flex flex-wrap items-center justify-center gap-2" data-call-preview-consent="">
      <button type="button" className={TOGGLE_PRESS} aria-pressed={consent.sendsAudio} aria-describedby={micHint} data-call-preview-mic="" onClick={() => callActions.setPreviewAudio(!consent.sendsAudio)}>
        {consent.sendsAudio ? null : <GlyphSvg glyph={CALL_SCREEN_GLYPHS.microphoneSlash} size={16} />}
        <span>{translate(language, 'call.preview.mic.a11y')}</span>
        <span id={micHint} className="sr-only">
          {translate(language, 'call.preview.mic.hint', name)}
        </span>
      </button>
      {call.media === 'video' ? (
        <button type="button" className={TOGGLE_PRESS} aria-pressed={consent.sendsVideo} aria-describedby={cameraHint} data-call-preview-camera="" onClick={() => callActions.setPreviewVideo(!consent.sendsVideo)}>
          {consent.sendsVideo ? null : <GlyphSvg glyph={CALL_SCREEN_GLYPHS.videoCameraSlash} size={16} />}
          <span>{translate(language, 'call.preview.camera.a11y')}</span>
          <span id={cameraHint} className="sr-only">
            {translate(language, 'call.preview.camera.hint', name)}
          </span>
        </button>
      ) : null}
    </div>
  );
}
