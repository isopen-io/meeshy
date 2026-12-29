import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { quickReplyAllowed } from '@/lib/send/served-regime';
import { safeLocalStorage } from '@/lib/storage';

import { onConnectionChange } from '../device/capability-tier';

import { fetchActiveCallId } from './active-call';
import { lazyCallReports } from './call-analytics-lazy';
import type { CaptionsContext, CaptionsPort } from './call-captions-controller';
import { callLensStore } from './call-lens-store';
import { createCameraEffects } from './camera-effects';
import { repairEndedCall } from './ended-call-repair';
import { browserConnection, dataProfileOf, type PathProfile } from './call-data-profile';
import { browserPreferenceStorage, preferredInputs, writeDevicePreference } from './call-devices';
import { acquireCallMedia, acquireCamera, acquireChosenInput, acquireDisplay } from './call-media';
import { createJournalRecorder, type JournalRecorder } from './call-network-journal-recorder';
import { createCallJournalStore } from './call-network-journal-store';
import type { QualityLoop, QualityLoopDeps } from './call-quality-loop';
import { callPreviewConsents } from './call-preview-consent';
import type { VideoCodecFamily } from './call-codec-probe';
import type { shapeSentSdp, videoCodecProbe } from './call-negotiation';
import { callStore } from './call-store';
import { playCue, primeTones, startTone, stopTone } from './call-tones';
import { currentCallTransport } from './call-transport';
import type { CallEngineDeps } from './engine';
import type { EngineConnectWatch, EngineConnectWatchDeps } from './engine-connect-watch';
import type { EngineExtras, EngineExtrasDeps } from './engine-extras';
import type { EnginePreview, EnginePreviewDeps } from './engine-preview';
import type { EngineQuality, EngineQualityDeps } from './engine-quality';
import { browserMediaGranted } from './media-granted';
import { createPeerLink, type OutgoingSignal, type PeerLinkDeps } from './peer-link';
import { selfZoomStore, sentZoom } from './self-zoom';
import { browserColorSupport, videoEffectsStore } from './video-effects';

/**
 * **LES DÉPENDANCES DU NAVIGATEUR** (#6382, #8047) — ce que le moteur
 * (`engine.ts`) reçoit hors des témoins : le socket, WebRTC, les médias,
 * l'horloge, la boucle de qualité et l'écoute du réseau. Même chunk que le
 * moteur (seul `engine.ts` l'importe).
 */

/** Rend la liste des pistes d'un flux — dans un navigateur, un `MediaStream` neuf pour que l'écran relise. */
function defaultCreateStream(tracks: readonly MediaStreamTrack[]): MediaStream {
  return new MediaStream([...tracks]);
}

/** Un changement de réseau : le retour en ligne, ou le type de connexion qui change (là où l'API existe). */
function watchBrowserNetwork(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener('online', onChange);
  const unwatchConnection = onConnectionChange(onChange);
  return () => {
    window.removeEventListener('online', onChange);
    unwatchConnection();
  };
}

/** Le profil de données du moment (#8697) : relu à chaque négociation, capture et relevé. */
const currentProfile = (): PathProfile => dataProfileOf(browserConnection());

const viewerId = (): string => resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }).id ?? '';

/**
 * Le journal réseau de chaque appel (#8698), écrit dans l'espace du compte
 * (`call-network-journal-store.ts`) : un seul enregistreur par onglet, posé au
 * premier chargement du moteur.
 */
let recorder: JournalRecorder | null = null;
const journalRecorder = (): JournalRecorder =>
  (recorder ??= createJournalRecorder({ store: callStore, journal: createCallJournalStore({ storage: safeLocalStorage(), now: Date.now }), viewerId, now: Date.now }));

/**
 * La boucle de qualité est un chunk à part (`budgets.json` › `call_quality`),
 * chargé au premier relevé : `getStats`, paliers et survie ne pèsent que sur un
 * appel CONNECTÉ, jamais sur la sonnerie.
 */
function lazyQualityLoop(deps: QualityLoopDeps): QualityLoop {
  const loop = import('./call-quality-loop').then((module) => module.createQualityLoop({ ...deps, profile: currentProfile }));
  return {
    tick: async () => {
      const tick = await (await loop).tick();
      if (tick !== null) journalRecorder().noteTick(tick);
      return tick;
    },
  };
}

/**
 * Les sous-titres sont un chunk à part (`budgets.json` › `call_captions`, #8048),
 * chargé au premier besoin d'un appel. Les gestes arrivés avant lui attendent,
 * dans l'ordre ; ensuite ils passent tout de suite — le « bye » d'un raccroché
 * doit partir AVANT que les liens se ferment.
 */
function lazyCaptions(ctx: CaptionsContext): CaptionsPort {
  let ready: CaptionsPort | null = null;
  const loading = import('./call-captions-runtime').then((module) => (ready = module.createBrowserCaptions(ctx)));
  const run = (fn: (port: CaptionsPort) => void): void => (ready === null ? void loading.then(fn) : fn(ready));
  return {
    receive: (event, payload) => run((port) => port.receive(event, payload)),
    toggle: () => run((port) => port.toggle()),
    micChanged: () => run((port) => port.micChanged()),
    attach: (userId, channel) => run((port) => port.attach(userId, channel)),
    stop: (bye) => run((port) => port.stop(bye)),
  };
}

/**
 * Les contrôles d'un appel en cours et les alertes des pairs sont un chunk à part
 * (`budgets.json` › `call_engine_extras`, #24454), chargé dès que le moteur se
 * construit — bien avant qu'un appel soit établi. Ce qui arrive avant lui attend,
 * dans l'ordre, remise à zéro COMPRISE (elle prend son rang au lieu de vider
 * l'attente : un geste pendu sous un bouton ne se résoudrait jamais) ; ensuite
 * tout passe tout de suite, comme `lazyCaptions`. `react` rend `false` tant qu'il
 * manque (geste d'appel établi, que le débit refuse de toute façon). Un chunk qui
 * ne charge pas ne fige rien : ce qui attendait se résout sans effet, et le geste
 * suivant retente le chargement — sauf la piste d'un périphérique choisi, rendue
 * aussitôt pour qu'aucun micro ni aucune caméra ne reste ouvert.
 */
type ExtrasModule = { readonly createEngineExtras: (deps: EngineExtrasDeps) => EngineExtras };

export function lazyExtras(ctx: EngineExtrasDeps, load: () => Promise<ExtrasModule> = () => import('./engine-extras')): EngineExtras {
  let ready: EngineExtras | null = null;
  let loading: Promise<EngineExtras> | null = null;
  const forget = (): void => void (loading = null);
  const via = async (use: (port: EngineExtras) => void | Promise<void>): Promise<void> =>
    ready === null ? (loading ??= load().then((module) => (ready = module.createEngineExtras(ctx)))).then(use, forget) : use(ready);
  void via(() => undefined);
  return {
    invite: (person) => via((port) => port.invite(person)),
    muteParticipant: (userId) => via((port) => port.muteParticipant(userId)),
    react: (emoji) => ready?.react(emoji) ?? false,
    receive: (event, payload) => via((port) => port.receive(event, payload)),
    reset: () => via((port) => port.reset()),
    toggleCamera: () => via((port) => port.toggleCamera()),
    switchCamera: () => via((port) => port.switchCamera()),
    selectCamera: (deviceId) => via((port) => port.selectCamera(deviceId)),
    toggleScreen: () => via((port) => port.toggleScreen()),
    releaseShareCamera: () => ready?.releaseShareCamera(),
    watch: () => void via((port) => port.watch()),
    replaceInput: async (kind, track) => {
      let taken = false;
      await via((port) => {
        taken = true;
        return port.replaceInput(kind, track);
      });
      if (!taken) track.stop();
    },
  };
}

/**
 * La boucle de relevés, l'écoute du réseau et la reprise (`engine-quality.ts`, #8047) sont un chunk à part
 * (`budgets.json` › `call_quality`), chargé dès que le moteur se construit — bien avant qu'un appel soit connecté.
 * Une mise en route demandée avant lui attend et passe à son arrivée ; un chunk qui ne charge pas ne fige rien.
 */
export function lazyQuality(ctx: EngineQualityDeps, load: () => Promise<{ readonly createEngineQuality: (deps: EngineQualityDeps) => EngineQuality }> = () => import('./engine-quality')): EngineQuality {
  const loading = load().then((module) => module.createEngineQuality(ctx));
  return { start: () => void loading.then((port) => port.start(), () => undefined) };
}

/**
 * Le guet de « Connexion… » (#24459) est un chunk à part (`budgets.json` › `call_connect_watch`),
 * chargé dès que le moteur se construit : le moteur n'avait plus de marge sous son plafond. Un
 * armement demandé avant lui passe à son arrivée, un arrêt l'annule ; un chunk qui ne charge pas
 * ne fige rien, et l'armement suivant retente.
 */
type ConnectWatchModule = { readonly createEngineConnectWatch: (deps: EngineConnectWatchDeps) => EngineConnectWatch };

export function lazyConnectWatch(ctx: EngineConnectWatchDeps, load: () => Promise<ConnectWatchModule> = () => import('./engine-connect-watch')): EngineConnectWatch {
  let ready: EngineConnectWatch | null = null;
  let wanted = false;
  let loading: Promise<void> | null = null;
  const ensure = (): void => {
    loading ??= load().then(
      (module) => {
        ready = module.createEngineConnectWatch(ctx);
        if (wanted) ready.start();
      },
      () => void (loading = null),
    );
  };
  ensure();
  return {
    start: () => {
      wanted = true;
      if (ready === null) ensure();
      else ready.start();
    },
    stop: () => {
      wanted = false;
      ready?.stop();
    },
  };
}

/**
 * L'aperçu avant décroché (#8796, `engine-preview.ts`) est un chunk à part
 * (`budgets.json` › `call_engine_preview`), chargé dès que le moteur se construit :
 * le moteur n'avait plus de marge sous son plafond (#25318). Ce qui arrive avant lui
 * attend, dans l'ordre (la fermeture comprise), puis passe tout de suite ; un chunk
 * qui ne charge pas ne fige rien — l'appel continue sans aperçu, et le geste suivant retente.
 */
type PreviewModule = { readonly createEnginePreview: (deps: EnginePreviewDeps) => EnginePreview };

export function lazyPreview(ctx: EnginePreviewDeps, load: () => Promise<PreviewModule> = () => import('./engine-preview')): EnginePreview {
  let ready: EnginePreview | null = null;
  let loading: Promise<EnginePreview> | null = null;
  const forget = (): void => void (loading = null);
  const via = (use: (port: EnginePreview) => void): void =>
    ready === null ? void (loading ??= load().then((module) => (ready = module.createEnginePreview(ctx)))).then(use, forget) : use(ready);
  via(() => undefined);
  return {
    ringing: () => via((port) => port.ringing()),
    receive: (event, payload) => via((port) => port.receive(event, payload)),
    setVideoTrack: (track) => via((port) => port.setVideoTrack(track)),
    hear: (audible) => via((port) => port.hear(audible)),
    begin: () => via((port) => port.begin()),
    setAudio: (sends) => via((port) => port.setAudio(sends)),
    setVideo: (sends) => via((port) => port.setVideo(sends)),
    close: () => via((port) => port.close()),
  };
}

/**
 * La négociation (`call-negotiation.ts` : codec matériel, réglage des descriptions envoyées)
 * est un chunk à part (`budgets.json` › `call_negotiation`, #26280), chargé dès que le moteur
 * se construit. Une description prête avant lui l'ATTEND, `NEGOTIATION_PATIENCE_MS` au plus
 * (#26713) : passé ce délai, ou s'il ne charge pas, elle part telle quelle (l'appel prime) et la
 * suivante profite du chunk arrivé, ou retente après un échec. Un candidat ICE n'attend que la
 * description qui le précède : le pair reçoit toujours l'offre avant ses candidats. Un renvoi
 * repart à l'identique et sans attendre, réglé ou non : le pair reconnaît une offre à son SDP.
 * La sonde des codecs, elle, ne s'attend jamais (ordre statique sinon).
 */
type NegotiationModule = { readonly shapeSentSdp: typeof shapeSentSdp; readonly videoCodecProbe: typeof videoCodecProbe };

export type Negotiation = {
  readonly shaped: (send: PeerLinkDeps['send']) => PeerLinkDeps['send'];
  readonly videoCodecEfficiency: () => ReadonlySet<VideoCodecFamily> | null;
};

/** Ce qu'une description accorde au chunk en route avant de partir telle quelle : un réseau lent ne retient pas la mise en relation. */
const NEGOTIATION_PATIENCE_MS = 1000;

export function lazyNegotiation(load: () => Promise<NegotiationModule> = () => import('./call-negotiation'), patienceMs = NEGOTIATION_PATIENCE_MS): Negotiation {
  let ready: NegotiationModule | null = null;
  let loading: Promise<void> | null = null;
  const sent = new WeakMap<OutgoingSignal, OutgoingSignal>();
  const ensure = (): Promise<void> =>
    (loading ??= load().then(
      (module) => {
        ready = module;
        module.videoCodecProbe.prime();
      },
      () => void (loading = null),
    ));
  void ensure();
  const readyOrOutOfPatience = (): Promise<void> =>
    new Promise((resolve) => {
      const timer = setTimeout(resolve, patienceMs);
      const done = (): void => {
        clearTimeout(timer);
        resolve();
      };
      void ensure().then(done, done);
    });
  return {
    videoCodecEfficiency: () => ready?.videoCodecProbe.current() ?? null,
    shaped: (send) => {
      let waiting: Promise<unknown> | null = null;
      const deliver = (signal: Exclude<OutgoingSignal, { readonly type: 'ice-candidate' }>) => {
        let shaped = sent.get(signal);
        if (shaped === undefined) {
          shaped = ready === null ? signal : { ...signal, sdp: ready.shapeSentSdp(signal.sdp, currentProfile(), callStore.getState().call?.quality?.profile) };
          sent.set(signal, shaped);
        }
        return send(shaped);
      };
      return (signal) => {
        if (signal.type === 'ice-candidate') {
          if (waiting === null) return send(signal);
          void waiting.then((): unknown => send(signal));
          return;
        }
        if (ready !== null || sent.has(signal)) return deliver(signal);
        const handed = readyOrOutOfPatience().then(() => ({ outcome: deliver(signal) }));
        const settled = handed.then(
          () => undefined,
          () => undefined,
        );
        waiting = settled;
        void settled.then(() => void (waiting === settled && (waiting = null)));
        return handed.then(async ({ outcome }) => (await outcome) ?? 'acked');
      };
    },
  };
}

/**
 * Les effets de ma vidéo (#8442) : le traitement des images est un chunk à
 * part (`budgets.json` › `call_video_effects`), chargé au premier effet qui
 * change l'image — couleur, visage, flou sans caméra qui le fasse, zoom
 * numérique (#8441) — jamais pour qui n'en pose aucun.
 */
const cameraEffects = createCameraEffects({
  effects: () => videoEffectsStore.getState().effects,
  zoom: () => sentZoom(selfZoomStore.getState(), callStore.getState().call),
  lens: () => callLensStore.getState().lens ?? undefined,
  colorSupported: browserColorSupport,
  loadPipeline: () => import('./video-effects-pipeline').then((module) => (camera, settings) => module.createEffectsPipeline(camera, settings)),
});

/**
 * Les rapports d'un appel (`call:analytics`, `call:quality-report`) sont un
 * chunk à part (`budgets.json` › `call_analytics_report`, #19894), préchargé
 * dès que le moteur se charge : s'il manque, l'appel continue sans eux.
 */
const reports = lazyCallReports(() => import('./call-analytics-report').then((module) => ({ analyticsPayload: module.browserAnalyticsPayload, qualityReport: module.qualityReport })));

export function loadDefaultEngineDeps(): Omit<CallEngineDeps, 'store'> {
  journalRecorder();
  const negotiation = lazyNegotiation();
  return {
    transport: currentCallTransport,
    viewerId,
    servesPlaintext: (conversationId) => quickReplyAllowed(conversationId, appQueryClient),
    fetchActiveCallId: (conversationId) => fetchActiveCallId(apiDeps, conversationId),
    acquireMedia: (options) => acquireCallMedia({ ...options, ...preferredInputs(), profile: currentProfile() }),
    mediaGranted: browserMediaGranted,
    acquireCamera: (facing) => (facing === 'environment' ? import('./rear-camera').then((module) => module.acquireRearCamera({ profile: currentProfile() })) : acquireCamera({ facing, cameraId: preferredInputs().cameraId, profile: currentProfile() })),
    acquireCameraDevice: (deviceId) => acquireChosenInput({ kind: 'camera', deviceId, profile: currentProfile() }),
    acquireMicrophone: () => acquireChosenInput({ kind: 'microphone', deviceId: null }),
    rememberCamera: (deviceId) => void writeDevicePreference(browserPreferenceStorage(), 'camera', deviceId),
    acquireDisplay: () => acquireDisplay(),
    createLink: (link) => createPeerLink({ ...link, send: negotiation.shaped(link.send), videoCodecEfficiency: negotiation.videoCodecEfficiency }),
    cameraEffects,
    createStream: defaultCreateStream,
    now: Date.now,
    schedule: (fn, ms) => setTimeout(fn, ms),
    cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    repeat: (fn, ms) => setInterval(fn, ms),
    stopRepeat: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
    tones: { start: startTone, stop: stopTone, cue: playCue, prime: primeTones },
    ringLabel: () => translate(currentInterfaceLanguage(), 'call.incoming.title.tab'),
    createQualityLoop: lazyQualityLoop,
    watchNetwork: watchBrowserNetwork,
    createQuality: lazyQuality,
    platform: () => (__SHELL__ ? 'android-shell' : 'web'),
    reports,
    createCaptions: lazyCaptions,
    createExtras: lazyExtras,
    createConnectWatch: lazyConnectWatch,
    createPreview: lazyPreview,
    previewConsents: callPreviewConsents,
    onJoinRefusedEnded: (ended) => repairEndedCall(appQueryClient, ended),
  };
}
