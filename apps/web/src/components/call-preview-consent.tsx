import { GlyphSvg } from '@/components/glyph';
import { CALL_SCREEN_GLYPHS } from '@/components/glyphs-call-screen';
import { callActions } from '@/lib/calls/call-actions';
import { INITIAL_PREVIEW_CONSENT } from '@/lib/calls/call-preview-consent';
import type { ActiveCall } from '@/lib/calls/call-store';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **CE QUE L'APPELÉ VOIT ET ENTEND AVANT DE DÉCROCHER** (#8796) — les deux boutons de l'appelant
 * pendant que ça sonne, miroir d'iOS `CallPreviewViews` : « Micro avant le décroché » et, sur un
 * appel vidéo, « Caméra avant le décroché ». Le choix est retenu pour ce correspondant.
 */
export function CallPreviewConsentToggles({ call, language }: { readonly call: ActiveCall; readonly language: InterfaceLanguage }) {
  if (call.isGroup) return null;
  const consent = call.previewConsent ?? INITIAL_PREVIEW_CONSENT;
  const mic = translate(language, 'call.preview.mic.a11y');
  const camera = translate(language, 'call.preview.camera.a11y');
  return (
    <div className="flex flex-wrap items-center justify-center gap-2" data-call-preview-consent="">
      <button type="button" className="glass-call call-press flex min-h-11 items-center gap-2 rounded-full px-4 text-mini font-semibold" aria-pressed={consent.sendsAudio} data-call-preview-mic="" onClick={() => callActions.setPreviewAudio(!consent.sendsAudio)}>
        {consent.sendsAudio ? null : <GlyphSvg glyph={CALL_SCREEN_GLYPHS.microphoneSlash} size={16} />}
        <span>{mic}</span>
      </button>
      {call.media === 'video' ? (
        <button type="button" className="glass-call call-press flex min-h-11 items-center gap-2 rounded-full px-4 text-mini font-semibold" aria-pressed={consent.sendsVideo} data-call-preview-camera="" onClick={() => callActions.setPreviewVideo(!consent.sendsVideo)}>
          {consent.sendsVideo ? null : <GlyphSvg glyph={CALL_SCREEN_GLYPHS.videoCameraSlash} size={16} />}
          <span>{camera}</span>
        </button>
      ) : null}
    </div>
  );
}
