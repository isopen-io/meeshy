import { appelNatif, coqueCourante, type CoqueNative } from '@/lib/native-shell';

import { shellPipStore } from './call-pip';
import { callStore } from './call-store';
import { bindShellCall, PONT_APPEL } from './shell-call';

/**
 * LES RÉELS de l'appel natif de la coque Android (#8049). Chargé par
 * `import()` derrière `__SHELL__` depuis `call-socket-bridge.ts` : absent du
 * build web, et hors du premier rendu de la coque (le pont ne se branche qu'à
 * la première connexion). Une coque iOS, ou une coque Android construite
 * avant `MeeshyCallPlugin`, ne déclare pas le pont : rien ne démarre.
 */

let started = false;

const androidCall = (coque: CoqueNative | undefined): ((methode: string, options: object) => Promise<unknown>) | null =>
  coque?.getPlatform?.() === 'android' ? appelNatif(coque, PONT_APPEL) : null;

export function startShellCall(coque: CoqueNative | undefined = coqueCourante()): void {
  const native = androidCall(coque);
  if (started || native === null) return;
  started = true;
  bindShellCall({
    native,
    listen: (event, listener) => void coque?.addListener?.(PONT_APPEL, event, listener),
    pictureInPicture: (active) => shellPipStore.setState({ active }),
    store: callStore,
    accept: () => void import('./call-actions').then(({ callActions }) => callActions.accept()),
    toggleMic: () => void import('./call-actions').then(({ callActions }) => callActions.toggleMic()),
    hangup: () => void import('./call-actions').then(({ callActions }) => callActions.hangup()),
    now: () => Date.now(),
  });
}

export { setShellAudioRoute, shellAudioRoutes, type ShellAudioRoutes } from './shell-audio-route';
