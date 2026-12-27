import { mapServerEndReason, type decodeAck } from './call-decode';
import { isCallLive, type ActiveCall } from './call-store';
import type { EffetDuRefus, JoinMark, JoinSettings } from './join-flights';

/**
 * **LA REJOINTE DE RECONNEXION DU MOTEUR** (#23459, #23535, #23536) — sortie de
 * `engine.ts` pour le garder sous son budget de lignes, sans changer un octet de
 * comportement. `engine.ts` lui prête sa lecture, la jointure unique
 * (`requestJoin`), l'adoption de l'accusé et le battement.
 */

export type EngineReconnectDeps = {
  readonly read: () => ActiveCall | null;
  /** Les départs restés dus repartent AVANT toute garde d'appel vivant. */
  readonly replayDepartures: () => void;
  readonly requestJoin: (callId: string, settings: JoinSettings, effetDuRefus: EffetDuRefus, mark?: JoinMark) => Promise<ReturnType<typeof decodeAck> | null>;
  /** La marque d'une reprise par geste encore en vol sur cet appel (#26715) : la rejointe qui la supplante la porte. */
  readonly pendingMark: (callId: string) => JoinMark | undefined;
  readonly afterJoinAck: (ack: ReturnType<typeof decodeAck>) => boolean;
  readonly startHeartbeat: (callId: string) => void;
  readonly finish: (reason: ReturnType<typeof mapServerEndReason>) => void;
};

/** Ce que l'écoute des événements d'appel rejoue à chaque (ré)authentification de la socket. */
export function createEngineReconnect(deps: EngineReconnectDeps): () => void {
  return () => {
    /* AVANT la garde d'appel vivant : une dette impayée concerne un appel qu'on a
       QUITTÉ, donc il n'y a plus d'appel courant pour la porter (#23536). */
    deps.replayDepartures();
    const call = deps.read();
    if (call === null || call.callId === null || !isCallLive(call) || call.phase.kind === 'incoming') return;
    const callId = call.callId;
    /* Par `requestJoin`, donc par `joinFlights` (#23459) : un raccroché pendant cet
       accusé devient une dette réglée APRÈS lui, au lieu d'un `call:end` immédiat qui
       croise la participation que la passerelle est en train de créer. Ses réglages
       viennent de l'état de l'appel — la reconnexion n'a pas de flux sous la main. */
    void (async () => {
      const ack = await deps.requestJoin(callId, { audioEnabled: !call.micMuted, videoEnabled: call.cameraOn }, 'laisse-l-appel-vivant', deps.pendingMark(callId));
      /* Vol abandonné : le départ dû est déjà parti, et l'appel courant n'est plus celui-ci. */
      if (ack === null || deps.read()?.callId !== callId) return;
      if (!ack.ok && ack.code === 'CALL_ENDED') deps.finish(mapServerEndReason(ack.endReason ?? 'completed'));
      /* **CETTE REJOINTE PEUT ÊTRE LA SEULE JOINTURE QUI ABOUTIT** (#23535), donc elle
         ADOPTE au lieu de ne rafraîchir que les serveurs ICE. Sa garde passe en phase
         `connecting` : elle s'exécute pendant que `joinExisting`, `joinLive` ou `accept`
         attendent leur accusé, et son vol SUPPLANTE le leur — après quoi `requestJoin`
         rend `null` à l'appelant d'origine, qui sort sans `afterJoinAck`. Sans adoption
         ici, l'appel restait en `connecting` POUR TOUJOURS, sans membres et sans
         battement, alors que les deux jointures avaient réussi côté serveur ; et une
         ligne qui ne BAT jamais sort du relevé de `getStaleHeartbeats`, donc le niveau 4
         de `CallCleanupService` ne peut plus juger la session, qui survit jusqu'au
         plafond horaire du niveau 2.

         Sur un appel DÉJÀ établi, l'adoption est sans effet de bord : `startHeartbeat`
         est idempotent, `adoptJoinedSession` ne touche pas la phase, et `remember` FUSIONNE
         (un membre connu garde son `link`). Relire le trombinoscope à la reconnexion est
         d'ailleurs ce qu'on veut : il a pu changer pendant la coupure. */
      if (ack.ok && deps.afterJoinAck(ack)) deps.startHeartbeat(callId);
    })();
  };
}
