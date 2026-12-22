import { useStore } from 'zustand/react';

import { StreamAudio } from '@/components/call-media-elements';
import { callStore } from '@/lib/calls/call-store';

/**
 * **LE SON DES PAIRS, HORS DE L'ÉCRAN** (#25559) — un `<audio>` par flux distant, monté par la couche d'appel et non par
 * le chunk de l'écran : si l'écran tarde ou ne vient pas, le secours garde un appel qu'on ENTEND. Quel que soit
 * l'affichage (plein écran, pastille, bulle), le son continue.
 */
export default function CallPeerAudio() {
  const remoteStreams = useStore(callStore, (state) => state.call?.remoteStreams);
  return (
    <>
      {Object.entries(remoteStreams ?? {}).map(([userId, stream]) => (
        <StreamAudio key={userId} stream={stream} />
      ))}
    </>
  );
}
