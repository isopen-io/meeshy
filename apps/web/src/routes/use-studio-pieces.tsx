import { lazy, Suspense, useEffect, useState, type ReactNode, type RefObject } from 'react';

import { contentLinkTarget } from '@meeshy/shared/utils/content-link';

import type { ComposerSceneSource } from '@/components/composer-attachment-panel';
import { loadContentLinkTarget, type ContentCardDeps } from '@/lib/api/content-card';
import { translate } from '@/lib/i18n-catalog';
import { loadSceneObjectCatalog, sceneObjectWords, type SceneObjectCatalog } from '@/lib/i18n-scene-object-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { currentStudioPage, studioTextRefusal, withPlacedWhileAnimated, type StudioDraft } from '@/lib/stories/studio';
import type { StudioPage } from '@/lib/stories/studio-page';
import { studioLinkAddress } from '@/lib/stories/studio-piece-fields';
import {
  pieceFormOf,
  pieceRestyles,
  studioLinkHost,
  studioLinkOfTarget,
  studioLinkRefused,
  trackedTokenOf,
  withLinkReplaced,
  withPosedLink,
  withPosedMention,
  withResolvedLink,
  withRestyledPiece,
  withTypedLink,
  type StudioPerson,
} from '@/lib/stories/studio-pieces';
import { mentionOfLayer, type StudioLink } from '@/lib/stories/studio-text';
import type { StudioTrack } from '@/lib/stories/studio-timeline';
import { impact } from '@/lib/view/haptics';
import { PieceMark } from '@/routes/story-compose-scene-marks';
import type { StudioObjectPieces } from '@/routes/use-studio-objects';

const StudioPiecePanel = lazy(() => import('@/routes/story-compose-piece-panel').then((m) => ({ default: m.StudioPiecePanel })));

type OpenPanel = { readonly kind: 'link'; readonly id?: string } | { readonly kind: 'mention' } | { readonly kind: 'publication' };

/** Ce que rend la recherche de la publication derrière une adresse. */
export type PublicationLookup = { readonly kind: 'found'; readonly link: StudioLink } | { readonly kind: 'none' } | { readonly kind: 'unreachable' };

/** Les mots de ces objets, chargés à l'ouverture du studio — aucune porte avant eux. */
function useWords(lang: InterfaceLanguage, enabled: boolean): SceneObjectCatalog | null {
  const [words, setWords] = useState(() => sceneObjectWords(lang));
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    loadSceneObjectCatalog(lang).then(
      (catalog) => live && setWords(catalog),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [lang, enabled]);
  return enabled ? words : null;
}

/**
 * **UN LIEN, UNE MENTION, UNE PUBLICATION SUR LA SCÈNE, CÔTÉ ÉCRAN** (#26804,
 * #26805, #26806) — leurs portes au panneau « Ajouter », le panneau qui les
 * pose et les modifie, le double toucher et « Changer de style », le texte qui
 * devient un lien, et leur nom. Ce que chaque geste écrit est à
 * `lib/stories/studio-pieces.ts`.
 *
 * Absents d'une RETOUCHE (`enabled` faux) : l'image rendue au fil n'emporte
 * que des pixels, un lien ou une mention y serait mort.
 */
export function useStudioPieces({
  lang,
  page,
  language,
  enabled,
  latest,
  edit,
  setDraft,
  head,
  api,
  onOpen,
  onPosed,
  startEditing,
}: {
  readonly lang: InterfaceLanguage;
  readonly page: StudioPage;
  readonly language: string;
  readonly enabled: boolean;
  readonly latest: RefObject<StudioDraft>;
  readonly edit: (change: (current: StudioDraft) => StudioDraft, key?: string | null) => void;
  readonly setDraft: (change: (current: StudioDraft) => StudioDraft) => void;
  readonly head: () => number;
  readonly api: ContentCardDeps;
  /** Le panneau s'ouvre : il prend la place de celui d'où il vient. */
  readonly onOpen: () => void;
  /** Un objet vient d'être posé : ses gestes montent au rail droit. */
  readonly onPosed: (id: string) => void;
  readonly startEditing: (id: string) => void;
}) {
  const words = useWords(lang, enabled);
  const [panel, setPanel] = useState<OpenPanel | null>(null);
  const [said, setSaid] = useState('');
  const layerOf = (id: string) => page.texts.find((layer) => layer.id === id);

  const show = (next: OpenPanel) => {
    onOpen();
    setPanel(next);
  };

  const nameOf = (id: string): string => {
    if (id === 'overlay') return translate(lang, 'story.studio.object.overlay');
    const layer = layerOf(id);
    if (layer?.link !== undefined) return studioLinkHost(layer.link);
    if (layer !== undefined && mentionOfLayer(layer) !== null) return layer.text.trim();
    return translate(lang, 'story.studio.object.text', { index: String(page.texts.findIndex((candidate) => candidate.id === id) + 1) });
  };

  const trackLabel = (track: StudioTrack): string => {
    if (track.kind === 'overlay') return translate(lang, 'story.studio.timeline.overlay');
    const layer = layerOf(track.id);
    return layer?.link === undefined ? (layer?.text.trim() ?? '') : studioLinkHost(layer.link);
  };

  /** Le lien suivi posé se complète quand sa cible est connue : un FAIT, pas un geste — l'historique n'en garde rien. */
  const complete = (id: string, link: StudioLink) => {
    const token = trackedTokenOf(link);
    if (token === null) return;
    void loadContentLinkTarget({ ...api, token }).then((result) => {
      const target = result.ok ? result.data : null;
      if (target !== null) setDraft((current) => withResolvedLink(current, id, studioLinkAddress(link), target));
    });
  };

  const pose = (change: (current: StudioDraft) => StudioDraft): string | null => {
    const known = new Set(currentStudioPage(latest.current).texts.map((layer) => layer.id));
    const id = currentStudioPage(change(latest.current)).selected;
    setPanel(null);
    if (id === null) return null;
    edit((current) => (known.has(id) ? change(current) : withPlacedWhileAnimated(change(current), id, head())));
    onPosed(id);
    return id;
  };

  const onLink = (link: StudioLink) => {
    const replaced = panel?.kind === 'link' ? panel.id : undefined;
    if (replaced === undefined) {
      const id = pose((current) => withPosedLink(current, link, language));
      if (id !== null) complete(id, link);
      return;
    }
    setPanel(null);
    edit((current) => withLinkReplaced(current, replaced, link));
    complete(replaced, link);
  };

  const lookUp = async (link: StudioLink): Promise<PublicationLookup> => {
    const target = contentLinkTarget(studioLinkAddress(link));
    if (target === null) return { kind: 'none' };
    if (target.kind === 'content') return { kind: 'found', link };
    const result = await loadContentLinkTarget({ ...api, token: target.token });
    if (!result.ok) return { kind: 'unreachable' };
    return result.data === null ? { kind: 'none' } : { kind: 'found', link: studioLinkOfTarget(link, result.data) };
  };

  const say = (draft: StudioDraft, id: string) => {
    const layer = currentStudioPage(draft).texts.find((candidate) => candidate.id === id);
    const form = layer === undefined ? null : pieceFormOf(layer);
    const name = Object.entries(words ?? {}).find(([key]) => key === `sceneObject.form.${form}`);
    if (name !== undefined) setSaid(name[1]);
  };

  const restyle = (id: string) => {
    impact('light');
    say(withRestyledPiece(latest.current, id), id);
    edit((current) => withRestyledPiece(current, id));
  };

  const onDoubleTap = (id: string) => {
    const layer = layerOf(id);
    if (layer !== undefined && pieceRestyles(layer)) restyle(id);
    else startEditing(id);
  };

  /** LA FIN D'UNE SAISIE (#26804) — un texte qui EST une adresse devient le lien, en un pas. */
  const typed = (id: string) => {
    if (!enabled) return;
    const converted = withTypedLink(latest.current, id);
    if (converted === latest.current) return;
    edit((current) => withTypedLink(current, id));
    // Publier lit le brouillon AVANT le rendu que ce geste provoque.
    latest.current = converted;
    setSaid(words?.['sceneObject.link.becameLink'] ?? '');
    const link = currentStudioPage(converted).texts.find((layer) => layer.id === id)?.link;
    if (link !== undefined) complete(id, link);
  };

  const objects: StudioObjectPieces = {
    isLink: (id) => layerOf(id)?.link !== undefined,
    restyleLabel: (id) => {
      const layer = layerOf(id);
      return words !== null && layer !== undefined && pieceRestyles(layer) ? words['sceneObject.restyle'] : null;
    },
    restyle,
    editLink: (id) => show({ kind: 'link', id }),
  };

  const source = (kind: 'link' | 'mention' | 'publication', catalog: SceneObjectCatalog): ComposerSceneSource => ({
    id: kind,
    label: catalog[`sceneObject.${kind}`],
    action: catalog[`sceneObject.${kind}.action`],
    glyph: <PieceMark kind={kind} />,
    onRequest: () => show({ kind }),
  });
  /** Une porte n'existe que si l'objet peut encore se poser (loi 4). */
  const sources: readonly ComposerSceneSource[] =
    words === null
      ? []
      : [
          ...(studioLinkRefused(latest.current) ? [] : [source('link', words)]),
          ...(studioTextRefusal(latest.current) !== null ? [] : [source('mention', words)]),
          ...(studioLinkRefused(latest.current) ? [] : [source('publication', words)]),
        ];

  const edited = panel?.kind === 'link' && panel.id !== undefined ? layerOf(panel.id)?.link : undefined;
  const layer: ReactNode =
    panel === null || words === null ? null : (
      <Suspense fallback={null}>
        <StudioPiecePanel
          key={panel.kind === 'link' ? (panel.id ?? 'link') : panel.kind}
          lang={lang}
          words={words}
          kind={panel.kind}
          {...(edited !== undefined ? { edited } : {})}
          onLink={onLink}
          onLookUp={lookUp}
          onPerson={(person: StudioPerson) => void pose((current) => withPosedMention(current, person, 'brand', language))}
          onClose={() => setPanel(null)}
        />
      </Suspense>
    );

  const announcement: ReactNode = (
    <p role="status" data-story-piece-said className="sr-only">
      {said}
    </p>
  );

  return { objects, nameOf, trackLabel, onDoubleTap, typed, sources, panel: layer, close: () => setPanel(null), announcement };
}
