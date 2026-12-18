import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { safeLocalStorage } from '@/lib/storage';

import { onConnectionChange } from '../device/capability-tier';

import { fetchActiveCallId } from './active-call';
import { lazyCallReports } from './call-analytics-lazy';
import type { CaptionsContext, CaptionsPort } from './call-captions-controller';
import { callLensStore } from './call-lens-store';
import { createCameraEffects } from './camera-effects';
import { repairEndedCall } from './ended-call-repair';
import { browserConnection, dataProfileOf, opusShapeFor, type DataProfile } from './call-data-profile';
import { browserPreferenceStorage, preferredInputs, writeDevicePreference } from './call-devices';
import { acquireCallMedia, acquireCamera, acquireChosenInput, acquireDisplay } from './call-media';
import { createJournalRecorder, type JournalRecorder } from './call-network-journal-recorder';
import { createCallJournalStore } from './call-network-journal-store';
import { shapeOpusSdp } from './call-opus-sdp';
import { shapeVideoSdp, videoShapeFor } from './call-video-sdp';
import type { QualityLoop, QualityLoopDeps } from './call-quality-loop';
import { callStore } from './call-store';
import { playCue, primeTones, startTone, stopTone } from './call-tones';
import { currentCallTransport } from './call-transport';
import type { CallEngineDeps } from './engine';
import type { EngineExtras, EngineExtrasDeps } from './engine-extras';
import { createPeerLink } from './peer-link';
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
const currentProfile = (): DataProfile => dataProfileOf(browserConnection());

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
 * dans l'ordre ; `react` rend `false` tant qu'il manque (la réaction est un geste
 * d'appel établi, et le débit la refuse de toute façon) ; remettre à zéro vide
 * l'attente, qui concernait l'appel d'avant.
 */
export function lazyExtras(ctx: EngineExtrasDeps): EngineExtras {
  let ready: EngineExtras | null = null;
  let waiting: Array<(port: EngineExtras) => void> = [];
  void import('./engine-extras').then((module) => {
    ready = module.createEngineExtras(ctx);
    const queue = waiting;
    waiting = [];
    for (const use of queue) use(ready);
  });
  const run = (use: (port: EngineExtras) => void): void => (ready === null ? void waiting.push(use) : use(ready));
  const ask = <T>(use: (port: EngineExtras) => Promise<T>): Promise<T> => new Promise((resolve, reject) => run((port) => use(port).then(resolve, reject)));
  return {
    invite: (person) => ask((port) => port.invite(person)),
    muteParticipant: (userId) => ask((port) => port.muteParticipant(userId)),
    react: (emoji) => ready?.react(emoji) ?? false,
    receive: (event, payload) => run((port) => port.receive(event, payload)),
    reset: () => (ready === null ? void (waiting = []) : ready.reset()),
    onPeerAlert: (event, payload) => run((port) => port.onPeerAlert(event, payload)),
    onRecordingNote: (event, payload) => run((port) => port.onRecordingNote(event, payload)),
    toggleCamera: () => ask((port) => port.toggleCamera()),
    switchCamera: () => ask((port) => port.switchCamera()),
    selectCamera: (deviceId) => ask((port) => port.selectCamera(deviceId)),
    toggleScreen: () => ask((port) => port.toggleScreen()),
    releaseShareCamera: () => ready?.releaseShareCamera(),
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
  return {
    transport: currentCallTransport,
    viewerId,
    fetchActiveCallId: (conversationId) => fetchActiveCallId(apiDeps, conversationId),
    acquireMedia: (options) => acquireCallMedia({ ...options, ...preferredInputs(), profile: currentProfile() }),
    acquireCamera: (facing) => (facing === 'environment' ? import('./rear-camera').then((module) => module.acquireRearCamera({ profile: currentProfile() })) : acquireCamera({ facing, cameraId: preferredInputs().cameraId, profile: currentProfile() })),
    acquireCameraDevice: (deviceId) => acquireChosenInput({ kind: 'camera', deviceId, profile: currentProfile() }),
    rememberCamera: (deviceId) => void writeDevicePreference(browserPreferenceStorage(), 'camera', deviceId),
    acquireDisplay: () => acquireDisplay(),
    createLink: (link) => createPeerLink({ ...link, shapeSdp: (sdp) => shapeVideoSdp(shapeOpusSdp(sdp, opusShapeFor(currentProfile())), videoShapeFor(currentProfile())) }),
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
    platform: () => (__SHELL__ ? 'android-shell' : 'web'),
    reports,
    createCaptions: lazyCaptions,
    createExtras: lazyExtras,
    onJoinRefusedEnded: (ended) => repairEndedCall(appQueryClient, ended),
  };
}
