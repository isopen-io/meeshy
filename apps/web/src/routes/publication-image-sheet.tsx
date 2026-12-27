import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';

import type { PublicationImageRequest } from '@/lib/export/publication-image-store';
import { mediaAuthorOf, type MessageCardMediaItem, type MessageCardSubject } from '@/lib/export/message-card-subject';
import type { RenderedSceneFile } from '@/lib/export/scene/scene-export-browser';
import type { SceneExportSubject } from '@/lib/export/scene/scene-export-subject';
import { translate } from '@/lib/i18n-catalog';
import { translateExportCard } from '@/lib/i18n-export-card-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

import { ExportCatalogGate } from './export-catalog-gate';
import { MessageExportSheet } from './thread-export-sheet';

/**
 * **« IMAGER » UNE PUBLICATION, DANS L'ATELIER DE CARTE** (#16393, #16166) —
 * le même atelier qu'un message et qu'un commentaire : fonds, filigrane,
 * cadres, dispositions. Une œuvre composée (post à scène, réel, story) y
 * arrive TOUT DE SUITE, en préparation : le moteur d'export de scène rend la
 * composition entière (`renderSceneFile`, sans feuille ni bandeau), puis le
 * fichier devient le média de la carte. Rien ne part avant lui.
 *
 * EN MODE RAPIDE (#21836), l'atelier n'est que le retour visuel de l'export :
 * la carte part au format par défaut dès qu'elle est peinte, et l'atelier se
 * referme. Une œuvre dont le rendu échoue ne part pas : l'atelier reste
 * ouvert, l'échec dit. L'annonce vit chez l'hôte (`announce`), parce que
 * l'atelier n'est plus là pour la dire quand l'enregistrement le referme.
 */
export type SceneFileRenderer = (scene: SceneExportSubject, signal: AbortSignal) => Promise<RenderedSceneFile | null>;

const browserSceneRenderer: SceneFileRenderer = async (scene, signal) => {
  const [{ renderSceneFile }, { exportedLanguagesOf }] = await Promise.all([import('@/lib/export/scene/scene-export-browser'), import('@/lib/export/scene/scene-export-launch')]);
  return renderSceneFile({
    subject: scene,
    audioContext: null,
    preferredLanguages: exportedLanguagesOf(scene.key),
    placeHere: translate(currentInterfaceLanguage(), 'scene.place.here'),
    signal,
  });
};

const SCENE_WIDTH = 720;
const SCENE_HEIGHT = 1280;

export type PublicationSheetPorts = Partial<Pick<ComponentProps<typeof MessageExportSheet>, 'paint' | 'thumbnail' | 'loadSources' | 'deliver' | 'storage' | 'createObjectURL' | 'revokeObjectURL'>>;

type SceneMedia = { readonly state: 'none' } | { readonly state: 'preparing' } | { readonly state: 'ready'; readonly item: MessageCardMediaItem } | { readonly state: 'failed' };

/** La scène EST la publication : elle se place comme tout média (au-dessus, à gauche, en fond), au lieu d'ouvrir la carte en héros comme le support d'un commentaire. */
export function sceneCardMediaOf(params: { readonly key: string; readonly file: RenderedSceneFile; readonly url: string; readonly subject: MessageCardSubject }): MessageCardMediaItem {
  const kind = params.file.mimeType.startsWith('video/') ? 'video' : 'image';
  return {
    id: `scene-${params.key}`,
    url: params.url,
    mimeType: params.file.mimeType,
    posterUrl: null,
    card: { kind, width: SCENE_WIDTH, height: SCENE_HEIGHT, mimeType: params.file.mimeType },
    author: mediaAuthorOf(params.subject.reply, false),
  };
}

function useSceneMedia(request: PublicationImageRequest, render: SceneFileRenderer, objectUrls: { readonly create: (blob: Blob) => string; readonly revoke: (url: string) => void }): SceneMedia {
  const [media, setMedia] = useState<SceneMedia>(request.scene === null ? { state: 'none' } : { state: 'preparing' });
  useEffect(() => {
    const scene = request.scene;
    if (scene === null) {
      setMedia({ state: 'none' });
      return;
    }
    setMedia({ state: 'preparing' });
    const controller = new AbortController();
    let url: string | null = null;
    void render(scene, controller.signal)
      .catch(() => null)
      .then((file) => {
        if (controller.signal.aborted) return;
        if (file === null) {
          setMedia({ state: 'failed' });
          return;
        }
        url = objectUrls.create(file.blob);
        setMedia({ state: 'ready', item: sceneCardMediaOf({ key: request.key, file, url, subject: request.subject }) });
      });
    return () => {
      controller.abort();
      if (url !== null) objectUrls.revoke(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request.key, request.scene, render]);
  return media;
}

export default function PublicationImageSheet({
  request,
  handle,
  onClose,
  announce,
  ports = {},
  renderScene = browserSceneRenderer,
  createObjectURL = (blob) => URL.createObjectURL(blob),
  revokeObjectURL = (url) => URL.revokeObjectURL(url),
}: {
  readonly request: PublicationImageRequest;
  readonly handle: string | null;
  readonly onClose: () => void;
  /** La voix de l'atelier — tenue par l'hôte, qui survit à la fermeture. */
  readonly announce: (message: string) => void;
  /** Les portes de l'atelier — injectées par les témoins. */
  readonly ports?: PublicationSheetPorts;
  readonly renderScene?: SceneFileRenderer;
  readonly createObjectURL?: (blob: Blob) => string;
  readonly revokeObjectURL?: (url: string) => void;
}) {
  const scene = useSceneMedia(request, renderScene, { create: createObjectURL, revoke: revokeObjectURL });
  const subject = useMemo<MessageCardSubject>(
    () => (scene.state === 'ready' ? { ...request.subject, media: [scene.item, ...request.subject.media] } : request.subject),
    [request.subject, scene],
  );
  const failed = scene.state === 'failed';
  const voice = useRef(announce);
  voice.current = announce;
  useEffect(() => voice.current(''), []);
  useEffect(() => {
    if (failed) voice.current(translateExportCard(currentInterfaceLanguage(), 'export.announce.failed'));
  }, [failed]);
  return (
    <ExportCatalogGate>
      <MessageExportSheet
        subject={subject}
        preparing={scene.state === 'preparing'}
        sealed={false}
        handle={handle}
        conversationTitle={null}
        quick={request.quick === true && !failed}
        announce={announce}
        onClose={onClose}
        {...ports}
      />
    </ExportCatalogGate>
  );
}
