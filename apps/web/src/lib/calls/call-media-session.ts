import type { ActiveCall } from './call-store';

/**
 * **L'APPEL SE PILOTE DEPUIS LE SYSTÈME ET L'IMAGE DANS L'IMAGE** (#26111) — la transposition web de CallKit
 * (`CallManager+CallKitProxy.swift`, `+MuteSync.swift`) : les actions d'appel de Media Session, que le
 * navigateur dessine dans sa fenêtre d'image dans l'image (vidéo seule comprise) et dans ses commandes de média.
 * Chaque action est posée à part : un navigateur qui en ignore une lève, les autres tiennent.
 */

export type CallSystemAction = 'hangup' | 'togglemicrophone' | 'togglecamera';

export type CallMediaSessionPort = {
  readonly setActionHandler: (action: string, handler: (() => void) | null) => void;
  readonly setMicrophoneActive?: (active: boolean) => unknown;
  readonly setCameraActive?: (active: boolean) => unknown;
};

const NONE: readonly CallSystemAction[] = [];
const VOICE: readonly CallSystemAction[] = ['hangup', 'togglemicrophone'];
const VIDEO: readonly CallSystemAction[] = [...VOICE, 'togglecamera'];

/**
 * Une sonnerie entrante n'a rien à raccrocher ni à couper ; pendant mon partage, la caméra est grisée dans la barre,
 * donc absente ici. Trois offres, trois listes FIXES : une même offre rend la même liste, l'hôte s'y abonne par identité.
 */
export function callSystemActions(call: Pick<ActiveCall, 'phase' | 'media' | 'screenSharing'>): readonly CallSystemAction[] {
  if (call.phase.kind === 'ended' || call.phase.kind === 'incoming') return NONE;
  return call.media === 'video' && !call.screenSharing ? VIDEO : VOICE;
}

/** Pose les poignées ; rend ce qui retire celles que le navigateur a acceptées. */
export function bindCallSystemControls(
  session: CallMediaSessionPort | undefined,
  actions: readonly CallSystemAction[],
  handlers: Readonly<Record<CallSystemAction, () => void>>,
): () => void {
  const set = (action: CallSystemAction, handler: (() => void) | null): boolean => {
    try {
      session?.setActionHandler(action, handler);
      return session !== undefined;
    } catch {
      return false;
    }
  };
  const posed = actions.filter((action) => set(action, handlers[action]));
  return () => {
    for (const action of posed) set(action, null);
  };
}

/* Absente, elle ne fait rien ; refusée (exception ou promesse rejetée), l'appel continue. */
const quietly = (report: () => unknown): void => {
  try {
    void Promise.resolve(report()).catch(() => undefined);
  } catch {
    return;
  }
};

export function reflectCallDevices(session: CallMediaSessionPort | undefined, state: { readonly micActive: boolean; readonly cameraActive: boolean }): void {
  quietly(() => session?.setMicrophoneActive?.(state.micActive));
  quietly(() => session?.setCameraActive?.(state.cameraActive));
}
