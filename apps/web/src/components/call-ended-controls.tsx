
import { RoundButton } from '@/components/call-round-button';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { CALL_SCREEN_GLYPHS } from '@/components/glyphs-call-screen';
import { FLOATING_GLYPHS } from '@/components/glyphs-floating';
import { appQueryClient } from '@/lib/api/query-client';
import { callActions } from '@/lib/calls/call-actions';
import type { ActiveCall } from '@/lib/calls/call-store';
import { canRetry } from '@/lib/calls/call-view';
import { requestVoicemail, voicemailOfferOf, type VoicemailOffer } from '@/lib/calls/voicemail-offer';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { plaintextWithheld } from '@/lib/send/served-regime';
import { recordingSupported } from '@/lib/view/use-recorder';
import { appSettingsOpener } from '@/lib/view/settings-recovery';
import { href, navigate } from '@/routes/route-table';

/**
 * **LES RÉPONSES DE L'ÉCRAN DE FIN** (#6382) — Fermer, Réessayer quand l'appel
 * peut être recomposé, et, sur un refus définitif du micro, les réglages de
 * l'app (#9033, comme le composeur #8882) : dans la coque Android, il ne se
 * redemande plus. Chargées à part (#17650) : un appel qui vit ne les paie pas,
 * et l'écran les précharge quand le navigateur souffle.
 *
 * « Laisser un message » (#21180) : l'appelant d'un appel 1:1 resté sans
 * réponse l'a sous la main dix secondes. Il n'est offert que là où le fil peut
 * l'envoyer — un navigateur qui enregistre, une conversation en clair (le web
 * ne scelle pas, #12975) : jamais un bouton qui ne mène à rien.
 */
export function CallEndedControls({ call, language }: { readonly call: ActiveCall; readonly language: InterfaceLanguage }) {
  const openAppSettings = appSettingsOpener();
  const voicemail = offeredVoicemail(call);
  return (
    <div className="flex items-start justify-center gap-10 px-8" data-call-ended-controls="">
      <RoundButton label={translate(language, 'call.close')} caption={translate(language, 'call.close')} size={60} glyph={<GlyphSvg glyph={CALL_SCREEN_GLYPHS.arrowsInSimple} size={24} />} onPress={callActions.dismiss} />
      {voicemail !== null ? (
        <RoundButton
          label={translate(language, 'call.voicemail.leave')}
          caption={translate(language, 'call.voicemail.leave')}
          size={60}
          glyph={<Glyph name="microphone" size={26} />}
          onPress={() => leaveVoicemail(voicemail)}
          data={{ 'data-call-voicemail': '' }}
        />
      ) : null}
      {canRetry(call) ? <RoundButton label={translate(language, 'call.retry')} caption={translate(language, 'call.retry')} tone="accept" size={60} glyph={<Glyph name="phone" size={26} />} onPress={callActions.retry} /> : null}
      {call.phase.kind === 'ended' && call.phase.reason === 'permission' && openAppSettings !== null ? (
        <RoundButton label={translate(language, 'call.openSettings')} caption={translate(language, 'call.openSettings')} size={60} glyph={<GlyphSvg glyph={FLOATING_GLYPHS.gear} size={24} />} onPress={openAppSettings} />
      ) : null}
    </div>
  );
}

function offeredVoicemail(call: ActiveCall): VoicemailOffer | null {
  const offer = voicemailOfferOf(call);
  if (offer === null || !recordingSupported()) return null;
  return plaintextWithheld(offer.conversationId, appQueryClient) ? null : offer;
}

function leaveVoicemail(offer: VoicemailOffer): void {
  requestVoicemail(offer);
  callActions.dismiss();
  navigate(href('thread', { conversation: offer.conversationId }));
}
