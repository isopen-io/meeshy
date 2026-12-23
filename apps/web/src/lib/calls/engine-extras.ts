import { createEngineAlerts, type EngineAlerts, type EngineAlertsDeps } from './engine-alerts';
import { createEngineCamera, type EngineCamera, type EngineCameraDeps } from './engine-camera';
import { createEngineCaptureLoss, type EngineCaptureLossDeps } from './engine-capture-loss';
import { createEngineHold } from './engine-hold';
import { createEngineControls, type EngineControls, type EngineControlsDeps } from './engine-controls';
import { createEngineInput, type EngineInput, type EngineInputDeps } from './engine-input';
import { createEngineScreen, type EngineScreen, type EngineScreenDeps } from './engine-screen';

/**
 * **CE QUE LE MOTEUR CHARGE À LA DEMANDE** (#24454) — les contrôles d'un appel en
 * cours (inviter, couper un pair, réagir), les alertes des pairs (capture,
 * enregistrement), les gestes de la caméra, le périphérique choisi en cours d'appel
 * (`engine-input.ts`, #25701) et le partage d'écran. Aucun ne sert avant que l'appel soit établi : le moteur les
 * reçoit par `CallEngineDeps.createExtras`, que le navigateur charge en chunk à
 * part (`call_engine_extras`, motif `call-analytics-lazy.ts`) et que les témoins
 * construisent tout de suite.
 */

export type EngineExtrasDeps = EngineControlsDeps & EngineAlertsDeps & EngineCameraDeps & EngineScreenDeps & EngineInputDeps & { readonly acquireMicrophone?: EngineCaptureLossDeps['acquireMicrophone'] | undefined };

export type EngineExtras = EngineControls & EngineAlerts & EngineCamera & EngineScreen & EngineInput & { readonly watch: () => void };

export function createEngineExtras(deps: EngineExtrasDeps): EngineExtras {
  const capture = createEngineCaptureLoss({ ...deps, replaceInput: (kind, track) => input.replaceInput(kind, track), setCamera: (track) => deps.setCamera(track) });
  const hold = createEngineHold(deps);
  const watchTracks = (): void => {
    capture.watch();
    hold.watch();
  };
  const watched: EngineExtrasDeps = {
    ...deps,
    setCamera: async (track: MediaStreamTrack | null, cameraOn?: boolean) => {
      await deps.setCamera(track, cameraOn);
      watchTracks();
    },
  };
  const input = createEngineInput(watched);
  const { toggleScreen, releaseShareCamera } = createEngineScreen(watched);
  const alerts = createEngineAlerts(deps);
  const controls = createEngineControls(deps);
  const receive = (event: string, payload: unknown): void => {
    alerts.receive(event, payload);
    controls.receive(event, payload);
  };
  const replaceInput: EngineInput['replaceInput'] = async (kind, track) => {
    await input.replaceInput(kind, track);
    watchTracks();
  };
  const camera = createEngineCamera(watched);
  const toggleCamera: EngineCamera['toggleCamera'] = () => (hold.refusesCameraActivation() ? Promise.resolve() : camera.toggleCamera());
  return { ...controls, receive, ...camera, toggleCamera, replaceInput, watch: watchTracks, toggleScreen, releaseShareCamera };
}
