import { createStore } from 'zustand/vanilla';

import { cameraMirrored } from '@/lib/media/camera-mirror';

import { hasVideo } from './call-view';
import type { ActiveCall } from './call-store';

/**
 * **L'IMAGE DANS L'IMAGE D'UN APPEL** (#8046, D10) — les règles de
 * `PiPCallController.swift` pour le web, sans DOM. Deux mécanismes :
 *
 * - **Document Picture-in-Picture** (Chromium 116+) : une vraie fenêtre, qui
 *   porte la vidéo ET les boutons de l'appel (micro, raccrocher, revenir) —
 *   c'est l'équivalent le plus proche de la PiP d'iOS ;
 * - **`requestPictureInPicture`** d'une `<video>` : la vidéo seule, partout
 *   où la première manque (Safari, Firefox).
 *
 * La coque Android (WebView) n'offre ni l'un ni l'autre : le bouton n'y est
 * pas dessiné. C'est l'ACTIVITÉ qui y flotte quand on quitte l'app (#8144) ;
 * `shellPipStore` dit à la page qu'elle est devenue la fenêtre flottante. La bascule AUTOMATIQUE quand l'onglet se masque passe par
 * l'action Media Session `enterpictureinpicture` : un navigateur refuse toute
 * image dans l'image sans geste, sauf par ce chemin.
 */

export type PipSupport = 'document' | 'video' | 'none';

export type PipEnvironment = { readonly documentPictureInPicture?: unknown; readonly pictureInPictureEnabled?: boolean | undefined };

export function pipSupport(env: PipEnvironment): PipSupport {
  if (env.documentPictureInPicture !== undefined && env.documentPictureInPicture !== null) return 'document';
  return env.pictureInPictureEnabled === true ? 'video' : 'none';
}

/** Ce que CE navigateur sait — lu hors de la fenêtre PiP, pour que l'écran et la bulle décident sans charger son chunk. */
export function browserPipSupport(): PipSupport {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 'none';
  const env = window as unknown as { readonly documentPictureInPicture?: unknown };
  return pipSupport({ documentPictureInPicture: env.documentPictureInPicture, pictureInPictureEnabled: (document as { readonly pictureInPictureEnabled?: boolean }).pictureInPictureEnabled });
}

/** Écrit par `shell-call.ts` depuis l'événement de la coque, lu par `call-pip-window.tsx`. */
export const shellPipStore = createStore<{ readonly active: boolean }>(() => ({ active: false }));

let opener: (() => Promise<boolean>) | null = null;

/**
 * La fenêtre PiP s'enregistre ici en montant (`call-pip-window.tsx`) : le
 * bouton l'appelle SYNCHRONEMENT, dans le geste. Passer par un `import()` au
 * clic laissait filer l'activation de l'utilisateur, et le navigateur
 * refusait la fenêtre (mesuré par `check-calls-during.mjs`).
 */
export function registerPipOpener(next: () => Promise<boolean>): () => void {
  opener = next;
  return () => {
    if (opener === next) opener = null;
  };
}

export function requestCallPip(): void {
  void opener?.();
}

/** Une fenêtre d'image dans l'image flotte (document ou vidéo seule) : le bouton de l'en-tête y voit une sortie à offrir. Écrit par `call-pip-window.tsx`. */
export const pipOpenStore = createStore<{ readonly open: boolean }>(() => ({ open: false }));

let closer: (() => void) | null = null;

/** La fenêtre PiP enregistre ici sa sortie : le bouton de l'en-tête la ferme dans le geste, sans charger son chunk. */
export function registerPipCloser(next: () => void): () => void {
  closer = next;
  return () => {
    if (closer === next) closer = null;
  };
}

export function requestCallPipExit(): void {
  closer?.();
}

/** `contain` pour un écran partagé (#8164) : un document ou un tableau se lit ENTIER, sur le fond neutre ; une caméra reste recadrée. */
export type PipSource = { readonly stream: MediaStream; readonly mirrored: boolean; readonly fit: 'cover' | 'contain' };

type PipCall = Pick<ActiveCall, 'members' | 'remoteStreams' | 'localStream' | 'cameraOn' | 'phase' | 'facing' | 'screenSharing'>;

/**
 * Ce que l'AUTRE envoie : son écran partagé d'abord (#8063), puis la vidéo du premier pair qui en
 * envoie. C'est l'élection PROPRE de la bulle d'appel réduit (P18.3) : sa caméra coupée, la bulle
 * montre son avatar, jamais ma vidéo.
 */
export function remoteSource(call: PipCall): PipSource | null {
  const members = Object.values(call.members);
  const shown = (userId: string): MediaStream | undefined => {
    const stream = call.remoteStreams[userId];
    return hasVideo(stream) ? stream : undefined;
  };
  const screen = members.filter((member) => member.screenSharing).map((member) => shown(member.userId)).find((stream) => stream !== undefined);
  if (screen !== undefined) return { stream: screen, mirrored: false, fit: 'contain' };
  const camera = members.filter((member) => member.cameraOn && !member.screenSharing).map((member) => shown(member.userId)).find((stream) => stream !== undefined);
  return camera === undefined ? null : { stream: camera, mirrored: false, fit: 'cover' };
}

/** Ce qui flotte dans la fenêtre PiP : ce que l'autre envoie, sinon ma caméra (dans le miroir de son aperçu, `cameraMirrored`). */
export function pipSource(call: PipCall): PipSource | null {
  const remote = remoteSource(call);
  if (remote !== null) return remote;
  if (!call.cameraOn || call.localStream === null || !hasVideo(call.localStream)) return null;
  return { stream: call.localStream, mirrored: cameraMirrored({ facing: call.facing, role: 'preview', screen: call.screenSharing }), fit: call.screenSharing ? 'contain' : 'cover' };
}

export type PipAspect = { readonly width: number; readonly height: number };

/** Le format de l'image qui flotte (#8144) : la coque Android y cale sa fenêtre. `null` tant que la piste ignore sa taille. */
export function pipAspect(source: PipSource | null): PipAspect | null {
  const track = source?.stream.getVideoTracks().find((candidate) => candidate.readyState !== 'ended');
  const settings = typeof track?.getSettings === 'function' ? track.getSettings() : {};
  const { width, height } = settings;
  return width !== undefined && height !== undefined && width > 0 && height > 0 ? { width, height } : null;
}

export function shouldOfferPip(call: PipCall, support: PipSupport): boolean {
  return support !== 'none' && call.phase.kind !== 'ended' && call.phase.kind !== 'incoming' && pipSource(call) !== null;
}

/**
 * La bascule AUTOMATIQUE à l'arrière-plan (#24161, iOS `CallPiPPolicy.content`) : la vidéo dès qu'elle peut flotter,
 * et l'AUDIO aussi là où la fenêtre est un document — elle y montre la carte de la personne. Une `<video>` seule
 * n'a rien à montrer d'un audio.
 */
export function shouldArmAutoPip(call: PipCall, support: PipSupport): boolean {
  if (shouldOfferPip(call, support)) return true;
  return support === 'document' && call.phase.kind !== 'ended' && call.phase.kind !== 'incoming';
}

export type AutoPipSession = { readonly setActionHandler: (action: string, handler: (() => void) | null) => void };

/**
 * Arme la bascule automatique ; rend ce qui la désarme. Une action inconnue
 * lève un `TypeError` (Firefox, Safari) : la bascule manque, l'appel non.
 */
export function armAutoPip(session: AutoPipSession | undefined, enter: () => void): () => void {
  const set = (handler: (() => void) | null): boolean => {
    try {
      session?.setActionHandler('enterpictureinpicture', handler);
      return session !== undefined;
    } catch {
      return false;
    }
  };
  const armed = set(enter);
  return () => {
    if (armed) set(null);
  };
}
