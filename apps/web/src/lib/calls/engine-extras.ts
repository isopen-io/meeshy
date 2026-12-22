import { createEngineAlerts, type EngineAlerts, type EngineAlertsDeps } from './engine-alerts';
import { createEngineCamera, type EngineCamera, type EngineCameraDeps } from './engine-camera';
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

export type EngineExtrasDeps = EngineControlsDeps & EngineAlertsDeps & EngineCameraDeps & EngineScreenDeps & EngineInputDeps;

export type EngineExtras = EngineControls & EngineAlerts & EngineCamera & EngineScreen & EngineInput;

export function createEngineExtras(deps: EngineExtrasDeps): EngineExtras {
  const { toggleScreen, releaseShareCamera } = createEngineScreen(deps);
  const alerts = createEngineAlerts(deps);
  const controls = createEngineControls(deps);
  const receive = (event: string, payload: unknown): void => {
    alerts.receive(event, payload);
    controls.receive(event, payload);
  };
  return { ...controls, receive, ...createEngineCamera(deps), ...createEngineInput(deps), toggleScreen, releaseShareCamera };
}
