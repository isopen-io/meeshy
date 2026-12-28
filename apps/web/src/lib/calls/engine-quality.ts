import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { markNetworkChange, withCodec, withMedia, withSample } from './call-analytics-samples';
import { createNetworkRecovery, watchBrowserNetworkPath } from './call-network-recovery';
import type { ActiveCall } from './call-store';
import type { CallEngineDeps } from './engine';
import type { Session } from './engine-session';

/**
 * **LA QUALITÉ D'UN APPEL, DANS LE MOTEUR** (#8047) — sortie de `engine.ts` pour
 * le garder sous son budget de lignes, sans changer un octet de comportement :
 * la boucle de relevés (2 s), l'écoute du réseau, la reprise sur changement de
 * chemin (#19776) et le rapport à la passerelle (5 s au plus).
 */

export const QUALITY_INTERVAL_MS = 2_000;
export const QUALITY_REPORT_MS = 5_000;
export const ANALYTICS_SNAPSHOT_MS = 60_000;

export type EngineQualityDeps = {
  readonly deps: Pick<CallEngineDeps, 'createQualityLoop' | 'watchNetwork' | 'watchNetworkPath' | 'transport' | 'now' | 'repeat' | 'reports' | 'platform'>;
  readonly read: () => ActiveCall | null;
  readonly update: (fn: (call: ActiveCall) => ActiveCall) => void;
  readonly emit: (event: string, payload: unknown) => void;
  readonly session: () => Session;
  readonly stream: () => MediaStream | null;
  /** Des identifiants TURN frais demandés AVANT que les liens relancent ICE (#24464). */
  readonly refreshTurn: () => void;
};

export type EngineQuality = { readonly start: () => void };

export function createEngineQuality(ctx: EngineQualityDeps): EngineQuality {
  const { deps, read, update, emit } = ctx;
  /** Les instantanés déjà partis, par appel : la minuterie vit ici, dans le chunk, jamais dans le moteur. */
  let snapshots = { callId: '', count: 0 };

  /**
   * Un onglet fermé ou tué ne passe jamais par `finish` (#25370) : chaque minute révolue d'un appel CONNECTÉ, le
   * rapport part avec `endReason: 'in_progress'` (iOS `startAnalyticsSnapshots`, Android `CallAnalyticsController`).
   * Une minute qui tombe en reconnexion, où les stats sont gelées, est SAUTÉE et jamais rattrapée au retour, comme iOS
   * (« sauter la fenêtre, pas la task »). Le rapport final part toujours à `finish`.
   */
  const snapshot = (callId: string): void => {
    const connectedAt = ctx.session().telemetry.connectedAt;
    const call = read();
    if (connectedAt === null || call === null) return;
    const due = Math.floor((deps.now() - connectedAt) / ANALYTICS_SNAPSHOT_MS);
    if (due <= (snapshots.callId === callId ? snapshots.count : 0)) return;
    snapshots = { callId, count: due };
    if (call.phase.kind !== 'connected') return;
    deps.reports.final(ctx.session().telemetry, { callId, now: deps.now(), isVideo: call.media === 'video', endReason: 'in_progress', platform: deps.platform() }, (payload) => emit(CLIENT_EVENTS.CALL_ANALYTICS, payload));
  };

  /** La phase de l'appel tant qu'il est connecté (#26718, iOS `callState == .connected`). */
  const connection = () => {
    const phase = read()?.phase;
    return phase?.kind === 'connected' ? phase : null;
  };

  /** Un relevé : le niveau et la survie à l'écran, l'échantillon au rapport de fin, le rapport à la passerelle (5 s au plus). */
  const sample = async (): Promise<void> => {
    const loop = ctx.session().loop;
    const callId = read()?.callId ?? null;
    if (loop === null || callId === null) return;
    const tick = await loop.tick();
    if (ctx.session().loop !== loop || read()?.callId !== callId) return;
    if (tick === null || connection() === null) return snapshot(callId);
    const session = ctx.session();
    const { total, stage, codec, media = {}, profile, audioBitrate } = tick;
    session.telemetry = withMedia(withCodec(withSample(session.telemetry, total), codec), media, total.jitter);
    update((current) => ({ ...current, quality: { level: total.level, packetLoss: total.packetLoss, rtt: total.rtt, jitter: total.jitter, audioKbps: total.audioKbps, videoKbps: total.videoKbps, survival: stage, profile, audioBitrate } }));
    if (total.level === 'poor') session.troubled = true;
    snapshot(callId);
    if (deps.now() - session.lastQualityReport < QUALITY_REPORT_MS) return;
    session.lastQualityReport = deps.now();
    deps.reports.quality(callId, total, deps.now(), (payload) => emit(CLIENT_EVENTS.CALL_QUALITY_REPORT, payload));
  };

  const start = (): void => {
    const session = ctx.session();
    if (session.qualityTimer !== null) return;
    session.loop = deps.createQualityLoop({
      links: () => [...ctx.session().links.entries()].map(([userId, link]) => [userId, link.connection()] as const),
      wantsVideo: () => (ctx.stream()?.getVideoTracks().length ?? 0) > 0,
      sharingScreen: () => read()?.screenSharing === true,
      now: deps.now,
      connection,
      peerSilent: (userId) => {
        const member = read()?.members[userId];
        return member !== undefined && member.micMuted && !member.cameraOn && !member.screenSharing;
      },
      heal: (userId) => {
        const link = ctx.session().links.get(userId);
        if (link === undefined) return;
        ctx.refreshTurn();
        link.restartIce();
      },
    });
    const unwatchTelemetry = deps.watchNetwork(() => void (ctx.session().telemetry = markNetworkChange(ctx.session().telemetry)));
    const recover = createNetworkRecovery({ now: deps.now, beforeRestart: ctx.refreshTurn, reconnect: () => deps.transport()?.reconnect?.(), links: () => ctx.session().links.values() });
    const unwatchPath = (deps.watchNetworkPath ?? watchBrowserNetworkPath)(recover);
    session.unwatchNetwork = () => {
      unwatchTelemetry();
      unwatchPath();
    };
    session.qualityTimer = deps.repeat(() => void sample(), QUALITY_INTERVAL_MS);
  };

  return { start };
}
