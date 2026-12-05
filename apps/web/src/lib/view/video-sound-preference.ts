/**
 * LE MUET DES VIDÉOS EST UNE PRÉFÉRENCE DE SESSION (#21530, miroir
 * `SharedAVPlayerManager.isMuted`) — la tuile du fil et chaque page de la
 * visionneuse lisent dans leur propre `<video>` : sans ce relais, couper le
 * son puis passer à la vidéo suivante le rouvrait. En mémoire seulement : un
 * rechargement repart son ouvert. Le muet FORCÉ par le navigateur (lecture
 * sonore refusée) ne s'écrit pas ici, il n'est pas un choix du lecteur.
 */
type Listener = () => void;

export type VideoSoundPreference = {
  readonly muted: () => boolean;
  readonly setMuted: (muted: boolean) => void;
  readonly subscribe: (listener: Listener) => () => void;
};

export function createVideoSoundPreference(): VideoSoundPreference {
  const listeners = new Set<Listener>();
  const state = { muted: false };
  return {
    muted: () => state.muted,
    setMuted: (muted) => {
      if (state.muted === muted) return;
      state.muted = muted;
      for (const listener of Array.from(listeners)) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

const session = createVideoSoundPreference();

export const videoSoundMuted = session.muted;
export const setVideoSoundMuted = session.setMuted;
export const subscribeVideoSound = session.subscribe;
