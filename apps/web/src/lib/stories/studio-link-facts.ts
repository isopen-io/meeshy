import { contentLinkTarget, type ContentPathTarget } from '@meeshy/shared/utils/content-link';
import { isSceneContentLink } from '@meeshy/shared/utils/scene-content-card';
import { SCENE_LINK_TITLE_SLOT, sceneLinkPosedScale } from '@meeshy/shared/utils/scene-link-pose';

import { loadContentLinkTarget, type ContentCardDeps } from '@/lib/api/content-card';
import { loadLinkPreview } from '@/lib/api/link-preview';

import { withPage, type StudioDraft } from './studio';
import { studioLinkAddress } from './studio-piece-fields';
import { linkedLayer, studioLinkOfTarget, trackedTokenOf } from './studio-pieces';
import type { StudioLink } from './studio-text';

/**
 * **CE QU'ON APPREND D'UN LIEN APRÈS SA POSE** (#26804, #26806) — la publication
 * d'un lien suivi, le titre d'une page. Rien ne s'écrit si l'objet ne porte plus
 * cette adresse ; la forme et le grossissement choisis depuis restent, rapportés
 * à la nouvelle largeur de la carte (`SceneTypedLinkPose.apply` iOS).
 *
 * Chargé au premier lien posé : un studio sans lien ne le télécharge pas.
 */
function withLearntLink(draft: StudioDraft, id: string, address: string, learnt: (link: StudioLink) => StudioLink): StudioDraft {
  const page = draft.pages.find((candidate) => candidate.texts.some((layer) => layer.id === id && layer.link !== undefined && studioLinkAddress(layer.link) === address));
  if (page === undefined) return draft;
  return withPage(draft, page.id, (current) => ({
    ...current,
    texts: current.texts.map((layer) => {
      if (layer.id !== id || layer.link === undefined) return layer;
      const link = learnt(layer.link);
      return { ...linkedLayer(layer, link), pose: { ...layer.pose, scale: (layer.pose.scale * sceneLinkPosedScale(link.slots)) / sceneLinkPosedScale(layer.link.slots) } };
    }),
  }));
}

export const withResolvedLink = (draft: StudioDraft, id: string, address: string, target: ContentPathTarget): StudioDraft =>
  withLearntLink(draft, id, address, (link) => studioLinkOfTarget(link, target));

/** Le titre se garde ENTIER : c'est le dessin qui le coupe. */
export function withPageTitle(draft: StudioDraft, id: string, address: string, title: string): StudioDraft {
  const read = title.trim();
  return read === '' ? draft : withLearntLink(draft, id, address, (link) => ({ ...link, slots: { ...link.slots, [SCENE_LINK_TITLE_SLOT]: read } }));
}

/** Ce que la passerelle sait de ce lien, en changement de brouillon ; `null` : rien à ajouter. */
export async function learntAbout(api: ContentCardDeps, id: string, link: StudioLink): Promise<((draft: StudioDraft) => StudioDraft) | null> {
  if (isSceneContentLink(link.slots)) return null;
  const address = studioLinkAddress(link);
  const token = trackedTokenOf(link);
  if (token === null) {
    const title = (await loadLinkPreview(api, address))?.title ?? null;
    return title === null ? null : (draft) => withPageTitle(draft, id, address, title);
  }
  const target = await loadContentLinkTarget({ ...api, token });
  const publication = target.ok ? target.data : null;
  return publication === null ? null : (draft) => withResolvedLink(draft, id, address, publication);
}

/** Ce que rend la recherche de la publication derrière une adresse. */
export type PublicationLookup = { readonly kind: 'found'; readonly link: StudioLink } | { readonly kind: 'none' } | { readonly kind: 'unreachable' };

export async function publicationOf(api: ContentCardDeps, link: StudioLink): Promise<PublicationLookup> {
  const target = contentLinkTarget(studioLinkAddress(link));
  if (target === null) return { kind: 'none' };
  if (target.kind === 'content') return { kind: 'found', link };
  const result = await loadContentLinkTarget({ ...api, token: target.token });
  if (!result.ok) return { kind: 'unreachable' };
  return result.data === null ? { kind: 'none' } : { kind: 'found', link: studioLinkOfTarget(link, result.data) };
}
