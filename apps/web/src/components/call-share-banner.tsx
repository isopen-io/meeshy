import '@/styles/call-button-press.css';
import { GlyphSvg } from '@/components/glyph';
import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { CALL_SCREEN_GLYPHS } from '@/components/glyphs-call-screen';
import { callActions } from '@/lib/calls/call-actions';
import { captureAlertOf } from '@/lib/calls/call-capture-alert';
import type { CallJournalNote } from '@/lib/calls/call-journal-notes';
import { callServicePills, servicePillBanners, servicePillSignalsOf, type ServicePills, type WebVideoNotice } from '@/lib/calls/call-service-pills';
import type { PresentBanners } from '@/lib/calls/call-top-banners';
import { HeldSwap } from '@/lib/calls/use-pill-motion';
import { translate } from '@/lib/i18n-catalog';
import { pipOpenStore, shellPipStore } from '@/lib/calls/call-pip';
import type { ActiveCall, CallMember } from '@/lib/calls/call-store';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { impact } from '@/lib/view/haptics';

/**
 * **LE BANDEAU « VOUS PARTAGEZ VOTRE ÉCRAN · ARRÊTER »** (P16.4 à P16.12, #17746 ; `CallScreenShareBanner`
 * d'iOS) — un bandeau de verre rouge pâle, 52 px, posé sous l'en-tête dans la pile des bandeaux
 * (`call-top-banners.ts`) : l'icône d'écran, la phrase, et « Arrêter » en bouton blanc de 44 px. Il
 * entre par le haut et repart vers le haut, comme l'en-tête (`HeldSwap`, forme `top`), et un toucher
 * qui range les commandes le range avec elles (`data-call-stow="top"`).
 *
 * Chunk à part (`budgets.json` › `call_top_banners`) : un appel qui ne partage pas ne le paie pas.
 */
export default function CallScreenShareBanner({ sharing, language, hidden }: { readonly sharing: boolean; readonly language: InterfaceLanguage; readonly hidden: boolean }) {
  return (
    <HeldSwap value={sharing ? true : null} shape="top" className="w-full px-3" data-call-screen-share-banner="">
      {() => (
        <div className="glass-call-danger flex min-h-[3.25rem] items-center justify-between gap-2 rounded-full py-1 pe-1 ps-4 text-body" role="status" data-call-stow="top" aria-hidden={hidden ? true : undefined}>
          <span className="flex min-w-0 items-center gap-2 font-semibold">
            <GlyphSvg glyph={CALL_SCREEN_GLYPHS.monitorArrowUp} size={18} />
            <span className="truncate">{translate(language, 'call.screen.sharing')}</span>
          </span>
          <button
            type="button"
            onClick={() => {
              impact('medium');
              callActions.toggleScreen();
            }}
            aria-label={translate(language, 'call.screen.stop')}
            className="call-button-press min-h-11 shrink-0 whitespace-nowrap rounded-full px-4 text-body font-bold"
            style={{ background: 'var(--color-on-media)', color: 'var(--ios-error-dark)' }}
            data-call-screen-share-stop=""
          >
            {translate(language, 'call.screen.stopShort')}
          </button>
        </div>
      )}
    </HeldSwap>
  );
}

/**
 * La puce de capture (R1, loi 13 ; #17963) : UNE seule, celle de la capture la plus récente (`captureAlertOf`, comme
 * iOS et Android), 44 px, en verre teinté rouge du kit, celui du bandeau de partage (`glass-call-danger`), posée sous
 * l'en-tête, en audio comme en vidéo. Elle vit dans le chunk des bandeaux du haut (`call_top_banners`), que l'appel
 * vivant précharge : elle ne paraît qu'avec une capture, et l'écran d'appel n'en paie que l'`import()`.
 */
export function CallCaptureAlerts({ members, notes = [], language }: { readonly members: Readonly<Record<string, CallMember>>; readonly notes?: readonly CallJournalNote[]; readonly language: InterfaceLanguage }) {
  const alert = captureAlertOf(members, notes);
  return (
    <div className="pointer-events-none flex max-w-full flex-col items-center gap-1 px-4" aria-live="assertive" data-call-capture-row="">
      {alert === null ? null : (
        <span key={`capture-${alert.member.userId}-${alert.kind}`} role="alert" className="inline-flex h-11 max-w-full items-center gap-2 whitespace-nowrap rounded-full px-3.5 text-[13px] font-semibold leading-none glass-call-danger" data-call-alert="capturing" data-call-capture-kind={alert.kind}>
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full border-2 border-current" data-call-alert-dot=""></span>
          <span className="truncate">{translate(language, alert.kind === 'screenshot' ? 'call.alert.screenshot' : 'call.alert.screenRecording', { name: alert.member.name })}</span>
        </span>
      )}
    </div>
  );
}

/**
 * Les alertes d'un pair (`call:quality-alert`, #8047) : son lien instable, une ICÔNE nommée (#24129) ; qu'il se
 * reconnecte (`call:peer-reconnecting`, #25359), une PHRASE, que la région vivante annonce seule. Dans une région
 * vivante, sous l'en-tête, sur le verre partagé du kit (loi 18.1). Elles vivent avec les bandeaux du haut (`call_top_banners`), que l'appel vivant
 * précharge : l'écran d'appel n'en paie que l'`import()`.
 */
export function CallPeerAlerts({ members, language }: { readonly members: Readonly<Record<string, CallMember>>; readonly language: InterfaceLanguage }) {
  return (
    <div className="flex flex-col items-center gap-1 px-4" aria-live="polite">
      {Object.values(members)
        .filter((member) => member.weakNetwork)
        .map((member) => (
          <MeeshyGlass as="span" key={`network-${member.userId}`} role="img" aria-label={translate(language, 'call.alert.weakNetwork', { name: member.name })} title={translate(language, 'call.alert.weakNetwork', { name: member.name })} density="dense" className="grid size-8 place-items-center rounded-full text-on-media" data-call-alert="weak-network">
            <GlyphSvg glyph={CALL_SCREEN_GLYPHS.cellSignalLow} size={16} />
          </MeeshyGlass>
        ))}
      {Object.values(members)
        .filter((member) => member.peerReconnecting === true)
        .map((member) => (
          <MeeshyGlass key={`reconnecting-${member.userId}`} density="dense" className="flex min-h-8 max-w-full items-center rounded-full px-3.5 text-mini font-semibold leading-4 text-on-media" data-call-alert="peer-reconnecting">
            <span className="truncate">{translate(language, 'call.alert.peerReconnecting', { name: member.name })}</span>
          </MeeshyGlass>
        ))}
    </div>
  );
}

const VIDEO_NOTICE_KEY = { paused: 'call.video.suspended' } as const;

/**
 * « Vidéo réduite » (E4, #18227 ; `CallVideoNoticePill` d'Android) : ma vidéo gelée à 2 i/s par un réseau
 * faible se dit « en pause » (#11513, le mot d'iOS « Vidéo en pause (connexion faible) »), dans une capsule
 * du verre partagé, maillon de la pile du haut. Annoncée
 * poliment (`role="status"`), deux lignes au plus dans ses 44 px : la phrase tient en allemand ou en
 * arabe. Quand elle se montre, c'est la loi des pastilles de service qui le dit.
 */
export function CallVideoNoticePill({ notice, language }: { readonly notice: WebVideoNotice; readonly language: InterfaceLanguage }) {
  return (
    <MeeshyGlass role="status" density="dense" className="flex min-h-11 max-w-full items-center rounded-full px-4 py-1.5 text-center text-mini font-semibold leading-4 text-on-media" data-call-video-notice={notice}>
      <span className="line-clamp-2">{translate(language, VIDEO_NOTICE_KEY[notice])}</span>
    </MeeshyGlass>
  );
}

/**
 * « En attente » (E3, #18227, #18397 ; `CallHoldBadge` d'Android) : le système a repris le micro (appel
 * GSM, alarme), l'appel se tait — c'est elle qui dit pourquoi on n'entend plus rien. Une capsule du verre
 * partagé, maillon de la pile du haut, annoncée poliment (`role="status"`) ; le même mot qu'Android.
 */
export function CallHoldPill({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <MeeshyGlass role="status" density="dense" className="flex min-h-11 max-w-full items-center rounded-full px-4 py-1.5 text-center text-body font-semibold text-on-media" data-call-hold="">
      <span className="line-clamp-2">{translate(language, 'call.hold')}</span>
    </MeeshyGlass>
  );
}

/**
 * La loi des pastilles de service (E3 · E4), lue ici et nulle part ailleurs. L'image dans l'image (fenêtre
 * du navigateur ou de la coque) se lit au rendu : le relevé de qualité, qui seul allume l'avis, rend
 * l'écran à chaque mesure.
 */
const pillsOf = (call: ActiveCall): ServicePills<WebVideoNotice> => callServicePills(servicePillSignalsOf(call, pipOpenStore.getState().open || shellPipStore.getState().active));

/** Les maillons que les pastilles posent dans la pile : ma vignette descend sous eux (`selfTileClearance`) — rien tant que l'appel ne vit pas. */
export const servicePresence = (call: ActiveCall, live: boolean): PresentBanners => Object.fromEntries(servicePillBanners(pillsOf(call)).map((banner) => [banner, live]));

/**
 * La puce de capture puis « Vidéo réduite », voisines dans la pile (capture · En attente · Vidéo réduite) :
 * chacune entre par le haut et repart vers le haut (`HeldSwap`, forme `top` ; un fondu seul sous Réduire les
 * animations), toujours montée à son rang pour se retenir le temps de repartir. Toutes deux se rangent au premier
 * toucher avec les autres bannières et reviennent au second (loi 11 ; R1.6, #17963, comme iOS #18364 et
 * Android #18376 ; « Vidéo réduite », comme iOS #18396). « En attente » s'allume quand le système
 * reprend le micro (#18397) et se range avec les commandes, comme « Vidéo réduite ».
 */
export function CallServiceBanners({ call, capturing, hidden, language }: { readonly call: ActiveCall; readonly capturing: boolean; readonly hidden: boolean; readonly language: InterfaceLanguage }) {
  const pills = pillsOf(call);
  const notice = pills.videoNotice;
  return (
    <>
      <HeldSwap value={capturing ? call : null} shape="top" className="flex w-full justify-center" data-call-stow="top" aria-hidden={hidden ? true : undefined} data-call-capture-slot="">
        {(held) => <CallCaptureAlerts members={held.members} notes={held.journalNotes ?? []} language={language} />}
      </HeldSwap>
      <HeldSwap value={pills.isHoldShown ? true : null} shape="top" className="flex w-full justify-center px-3" data-call-stow="top" aria-hidden={hidden ? true : undefined} data-call-hold-slot="">
        {() => <CallHoldPill language={language} />}
      </HeldSwap>
      <HeldSwap value={notice === 'none' ? null : notice} shape="top" className="flex w-full justify-center px-3" data-call-stow="top" aria-hidden={hidden ? true : undefined} data-call-video-notice-slot="">
        {(held) => <CallVideoNoticePill notice={held} language={language} />}
      </HeldSwap>
    </>
  );
}
