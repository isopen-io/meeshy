import { createEngineAlerts, type EngineAlerts, type EngineAlertsDeps } from './engine-alerts';
import { createEngineCamera, type EngineCamera, type EngineCameraDeps } from './engine-camera';
import { createEngineControls, type EngineControls, type EngineControlsDeps } from './engine-controls';
import { createEngineInputs, type EngineInputs, type EngineInputsDeps } from './engine-inputs';
import { createEngineScreen, type EngineScreen, type EngineScreenDeps } from './engine-screen';

/**
 * **CE QUE LE MOTEUR CHARGE À LA DEMANDE** (#24454) — les contrôles d'un appel en
 * cours (inviter, couper un pair, réagir), les alertes des pairs (capture,
 * enregistrement), les gestes de la caméra, le changement d'entrée (#18657) et le partage d'écran. Aucun ne sert avant que l'appel soit établi : le moteur les
 * reçoit par `CallEngineDeps.createExtras`, que le navigateur charge en chunk à
 * part (`call_engine_extras`, motif `call-analytics-lazy.ts`) et que les témoins
 * construisent tout de suite.
 */

export type EngineExtrasDeps = EngineControlsDeps & EngineAlertsDeps & EngineCameraDeps & EngineScreenDeps & EngineInputsDeps;

export type EngineExtras = EngineControls & EngineAlerts & EngineCamera & EngineScreen & EngineInputs;

export function createEngineExtras(deps: EngineExtrasDeps): EngineExtras {
  const { toggleScreen, releaseShareCamera } = createEngineScreen(deps);
  return { ...createEngineControls(deps), ...createEngineAlerts(deps), ...createEngineCamera(deps), ...createEngineInputs(deps), toggleScreen, releaseShareCamera };
}
