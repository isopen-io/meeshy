import { useEffect, useState, type ComponentProps } from 'react';

import { appContentFirst, type ContentFirst } from '@/lib/view/content-first';

import { AvatarFace } from './avatar-face';
import type { PeerAvatar, PeerAvatarArrival } from './peer-avatar';

type PeerAvatarModule = typeof import('./peer-avatar');

let arrived: PeerAvatarModule | null = null;

const loadPeerAvatar = (gate: ContentFirst): Promise<PeerAvatarModule> =>
  gate.shown.then(() => import('./peer-avatar')).then((module) => {
    arrived = module;
    return module;
  });

const NOTHING: PeerAvatarArrival = { presence: 'offline', ring: null };

/**
 * **`PeerAvatar`, SANS SA CHAÎNE DANS LE CHEMIN CRITIQUE** (#25659) — la visionneuse de stories peint son média avant
 * de savoir ce que l'auteur porte. Sa présence, son cercle, sa batterie, son humeur et son contour (`peer-avatar.tsx`,
 * une trentaine de modules) arrivent par `import()`, lancé quand la route a montré son contenu (`content-first.ts`,
 * immédiat hors de `/story/:id`) : sinon ses chunks se chargent pendant le média et finissent avant lui. Jusque-là,
 * l'avatar se peint nu, à sa taille, avec sa photo.
 *
 * Jusque-là, c'est `AvatarFace`, sans le module du contour. Sans contour, la même `AvatarFace` reste montée à la même
 * place de l'arbre après l'arrivée : la photo n'est pas remontée, donc ni les initiales ni un vide ne passent devant.
 * Avec un contour, l'avatar passe dans son cadre à l'arrivée, dans la même empreinte, comme le contour de #25638. Les signaux sont lus par `PeerAvatarArrival`, une sonde montée à
 * côté, qui les remonte ici. Une fois le chunk chargé, un avatar monté ensuite les reçoit avant sa première peinture.
 *
 * Un RELAIS au sens de `check-avatar-src` : il répand ce que l'hôte lui donne, la photo comprise. Ce que l'hôte pose
 * lui-même prime sur ce qui arrive, comme pour `PeerAvatar`.
 */
export function DeferredPeerAvatar({
  presenceKey,
  personKey = presenceKey,
  withMood = true,
  ringRef,
  gate = appContentFirst,
  ring: hostRing,
  ringRoom,
  ringDecor,
  ringOutset,
  ...props
}: ComponentProps<typeof PeerAvatar> & { readonly gate?: ContentFirst }) {
  const [module, setModule] = useState<PeerAvatarModule | null>(arrived);
  const [carried, setCarried] = useState<PeerAvatarArrival>(NOTHING);

  useEffect(() => {
    if (module !== null) return undefined;
    let live = true;
    void loadPeerAvatar(gate).then((loaded) => {
      if (live) setModule(loaded);
    });
    return () => {
      live = false;
    };
  }, [module, gate]);

  const { presence, ring: arrivedRing, ...signals } = carried;
  const ring = hostRing ?? arrivedRing;
  const frame = {
    ...(ringRoom === undefined ? {} : { ringRoom }),
    ...(ringDecor === undefined ? {} : { ringDecor }),
    ...(ringOutset === undefined ? {} : { ringOutset }),
  };
  return (
    <>
      {module === null ? null : (
        <module.PeerAvatarSignals presenceKey={presenceKey} personKey={personKey} withMood={withMood} ringRef={ringRef} onArrival={setCarried} />
      )}
      {module === null || ring === null ? (
        <AvatarFace {...signals} {...props} presence={presence} />
      ) : (
        <module.RingedAvatar {...signals} {...props} {...frame} presence={presence} ringRef={null} ring={ring} />
      )}
    </>
  );
}
