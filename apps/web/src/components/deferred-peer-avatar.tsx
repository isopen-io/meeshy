import { useEffect, useState, type ComponentProps } from 'react';

import { Avatar } from './avatar';
import type { PeerAvatar, PeerAvatarArrival } from './peer-avatar';

type PeerAvatarModule = typeof import('./peer-avatar');

let arrived: PeerAvatarModule | null = null;

const loadPeerAvatar = (): Promise<PeerAvatarModule> =>
  import('./peer-avatar').then((module) => {
    arrived = module;
    return module;
  });

const NOTHING: PeerAvatarArrival = { presence: 'offline', ring: null };

/**
 * **`PeerAvatar`, SANS SA CHAÎNE DANS LE CHEMIN CRITIQUE** (#25659) — la visionneuse de stories peint son média avant
 * de savoir ce que l'auteur porte. Sa présence, son cercle, sa batterie, son humeur et son contour (`peer-avatar.tsx`,
 * une trentaine de modules) arrivent par `import()` ; jusque-là, l'avatar se peint nu, à sa taille, avec sa photo.
 *
 * Le même `Avatar` reste monté à la même place de l'arbre avant et après l'arrivée : la photo n'est pas remontée, donc
 * ni les initiales ni un vide ne passent devant. Les signaux sont lus par `PeerAvatarArrival`, une sonde montée à
 * côté, qui les remonte ici. Une fois le chunk chargé, un avatar monté ensuite les reçoit avant sa première peinture.
 *
 * Un RELAIS au sens de `check-avatar-src` : il répand ce que l'hôte lui donne, la photo comprise. Ce que l'hôte pose
 * lui-même prime sur ce qui arrive, comme pour `PeerAvatar`.
 */
export function DeferredPeerAvatar({ presenceKey, personKey = presenceKey, withMood = true, ringRef, ...props }: ComponentProps<typeof PeerAvatar>) {
  const [module, setModule] = useState<PeerAvatarModule | null>(arrived);
  const [carried, setCarried] = useState<PeerAvatarArrival>(NOTHING);

  useEffect(() => {
    if (module !== null) return undefined;
    let live = true;
    void loadPeerAvatar().then((loaded) => {
      if (live) setModule(loaded);
    });
    return () => {
      live = false;
    };
  }, [module]);

  const { presence, ring, ...signals } = carried;
  return (
    <>
      {module === null ? null : (
        <module.PeerAvatarSignals presenceKey={presenceKey} personKey={personKey} withMood={withMood} ringRef={ringRef} onArrival={setCarried} />
      )}
      <Avatar {...signals} {...props} presence={presence} ring={props.ring ?? ring} />
    </>
  );
}
