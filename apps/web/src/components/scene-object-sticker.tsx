import { lazy, Suspense, useContext, type ReactNode } from 'react';

import { sceneContentOf } from '@meeshy/shared/utils/scene-content-card';

import { objectMediaSrc, type SceneCarrier } from '@/lib/canvas/carrier';
import type { CanvasObject } from '@/lib/canvas/document';
import { isDrawnSticker, linkFaceOf, placeCardOf } from '@/lib/canvas/link-face';
import { sceneLinkAddress } from '@/lib/canvas/scene-openings';
import { sceneSideOf } from '@/lib/canvas/link-face-style';
import { STICKER_MIN_PX, stickerWidthFraction } from '@/lib/canvas/sticker';
import { stickerRenditions } from '@/lib/canvas/sticker-rendition';
import { cqw } from '@/lib/canvas/units';

import type { SceneClockHandle } from './scene-clock';
import { SceneContentBox } from './scene-content-box';
import { SceneObjectFrame } from './scene-object-frame';
import { SceneAddressLink, SceneReachContext } from './scene-opening';
import { SceneStickerArt } from './scene-sticker-art';

const SceneContentCard = lazy(() => import('./scene-content-card'));
const SceneLinkSticker = lazy(() => import('./scene-link-sticker'));
const ScenePlaceCardSticker = lazy(() => import('./scene-link-sticker').then((m) => ({ default: m.ScenePlaceCardSticker })));

/**
 * Un STICKER — son GABARIT redessiné (un `cat.<id>` par le SVG du catalogue,
 * un `mee.<id>` par le moteur Mee, #22969 ; un lien, un lieu ou une publication
 * par leur propre dessin, #25082 et #26806), sinon l'image jointe, l'emoji, et
 * le repli générique (`stickerRenditions`, jamais rejeté tant qu'une source
 * est désignée). Le MOUVEMENT posé (`payload.animation`) n'est PAS rendu —
 * décoration FIXE, décision « propriété, pas kind »
 * (`meeshy-composer-modele.md:82-124`, #4911, § 9 Q9) ; l'animation PROPRE au
 * dessin, elle, joue.
 */
export function SceneObjectSticker({
  object,
  carrier,
  preferredLanguages,
  clock,
}: {
  readonly object: CanvasObject;
  readonly carrier: SceneCarrier;
  readonly preferredLanguages: readonly string[];
  readonly clock: SceneClockHandle | null;
}) {
  const content = contentOf(object, preferredLanguages) ?? artOf(object, carrier);
  if (content === null) return null;
  return (
    <SceneObjectFrame object={object} kind="sticker" clock={clock} drawn={isDrawnSticker(object.payload)}>
      <LinkedSticker object={object}>{content}</LinkedSticker>
    </SceneObjectFrame>
  );
}

const slotsOf = (payload: CanvasObject['payload']): Readonly<Record<string, string>> | null =>
  typeof payload.slots === 'object' && payload.slots !== null ? (payload.slots as Readonly<Record<string, string>>) : null;

/** La publication qu'un sticker montre (`sceneContentOf`), ou `null`. */
const contentRefOf = ({ payload }: CanvasObject) => sceneContentOf({ templateId: typeof payload.templateId === 'string' ? payload.templateId : null, slots: slotsOf(payload) });

/** Les gabarits que ce lecteur dessine lui-même. L'échelle posée vient du cadre de l'objet, jamais de leur taille. */
function contentOf(object: CanvasObject, preferredLanguages: readonly string[]): ReactNode {
  const { payload } = object;
  const side = sceneSideOf(payload.baseSize);
  const publication = contentRefOf(object);
  if (publication !== null) {
    return (
      <Suspense fallback={<SceneContentBox side={side} state="loading" />}>
        <SceneContentCard target={publication} side={side} scale={object.transform.scale} preferredLanguages={preferredLanguages} />
      </Suspense>
    );
  }
  const link = linkFaceOf(payload);
  if (link !== null) {
    return (
      <Suspense fallback={null}>
        <SceneLinkSticker face={link} side={side} />
      </Suspense>
    );
  }
  const place = placeCardOf(payload);
  return place === null ? null : (
    <Suspense fallback={null}>
      <ScenePlaceCardSticker card={place} side={side} />
    </Suspense>
  );
}

function artOf(object: CanvasObject, carrier: SceneCarrier): ReactNode {
  const { payload } = object;
  const renditions = stickerRenditions(payload, objectMediaSrc(object, carrier));
  if (renditions.length === 0) return null;
  const baseSize = typeof payload.baseSize === 'number' ? payload.baseSize : undefined;
  // `max(8px, Ncqw)` — le plancher de `CanvasGeometry.stickerFontSize`, posé
  // ICI parce qu'il est en PIXELS : `stickerWidthFraction` ne connaît que
  // l'espace design (revue-correction #6901, T-D10c).
  const size = `max(${STICKER_MIN_PX}px, ${cqw(stickerWidthFraction(baseSize, object.transform.scale))})`;
  return <SceneStickerArt renditions={renditions} size={size} uid={`scene-${object.id}`} />;
}

/** Dans un lecteur, un lien s'ouvre au toucher — même d'une forme que ce lecteur ne dessine pas. La carte d'une publication porte son propre geste. */
function LinkedSticker({ object, children }: { readonly object: CanvasObject; readonly children: ReactNode }) {
  const reach = useContext(SceneReachContext);
  const address = reach === 'open' && contentRefOf(object) === null ? sceneLinkAddress(object.payload) : null;
  if (address === null) return children;
  const face = linkFaceOf(object.payload);
  const label = [face?.title, face?.host ?? address].filter((part) => part !== undefined).join(', ');
  return (
    <SceneAddressLink href={address} label={label} scale={object.transform.scale}>
      {children}
    </SceneAddressLink>
  );
}
