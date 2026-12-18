import { GlyphSvg } from '@/components/glyph';
import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { CALL_BUBBLE_GLYPHS } from '@/components/glyphs-call-bubble';
import { CALL_SCREEN_GLYPHS } from '@/components/glyphs-call-screen';
import { CALL_VIEW_GLYPHS } from '@/components/glyphs-call-view';
import { useSignalingConnected } from '@/lib/calls/call-signaling';
import { CALL_STATE_ICON_KEY, callStateIcons, type CallStateIcon } from '@/lib/calls/call-state-icon';
import type { ActiveCall } from '@/lib/calls/call-store';
import type { CallLayout } from '@/lib/calls/call-view';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';

/** #24129 — une pastille d'état est une ICÔNE : son texte d'hier devient son nom accessible (et sa bulle d'aide). */
const STATE_ICON_GLYPH = {
  reconnecting: CALL_BUBBLE_GLYPHS.arrowsClockwise,
  offline: CALL_BUBBLE_GLYPHS.wifiSlash,
  'weak-network': CALL_SCREEN_GLYPHS.cellSignalLow,
  'mic-muted': CALL_SCREEN_GLYPHS.microphoneSlash,
  'peer-muted': CALL_VIEW_GLYPHS.speakerSlash,
  'signaling-degraded': CALL_SCREEN_GLYPHS.cloudSlash,
} as const satisfies Readonly<Record<CallStateIcon, unknown>>;

/**
 * **LA RANGÉE DES ICÔNES D'ÉTAT DE L'APPEL** (#24129 ; `CallStateIcon.statusRow` d'iOS) et l'annonce du serveur perdu.
 * Chunk à part (`budgets.json` › `call_state_icons`, #18528) : l'écran d'appel n'en paie que l'`import()`, qu'il lance
 * dès que l'appel vit — un réseau déjà perdu ne le chargerait plus.
 */
export function CallStateIconRow({ call, layout, language }: { readonly call: ActiveCall; readonly layout: CallLayout; readonly language: InterfaceLanguage }) {
  const icons = callStateIcons(call, { online: useOnline(), signalingConnected: useSignalingConnected(), layout });
  return (
    <>
      {icons.length > 0 ? (
        <div className="flex flex-wrap justify-center gap-2 px-4" data-call-pill-row="" data-call-chrome-fade="">
          {icons.map((icon) => (
            <MeeshyGlass as="span" key={icon} role="img" aria-label={translate(language, CALL_STATE_ICON_KEY[icon])} title={translate(language, CALL_STATE_ICON_KEY[icon])} density="dense" className="grid size-8 place-items-center rounded-full" data-call-pill={icon}>
              <GlyphSvg glyph={STATE_ICON_GLYPH[icon]} size={16} />
            </MeeshyGlass>
          ))}
        </div>
      ) : null}
      <span className="sr-only" role="status" aria-live="polite" data-call-signaling-announce="">
        {icons.includes('signaling-degraded') ? translate(language, CALL_STATE_ICON_KEY['signaling-degraded']) : ''}
      </span>
    </>
  );
}
