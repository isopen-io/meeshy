import { contentLinkTarget, type ContentPathTarget } from '@meeshy/shared/utils/content-link';
import { SCENE_LINK_HOST_SLOT, sceneContentSlots } from '@meeshy/shared/utils/scene-content-card';
import { isSafeSceneLinkUrl, SCENE_LINK_URL_SLOT } from '@meeshy/shared/utils/scene-link';
import {
  nextSceneLinkStyle,
  nextSceneMentionVariant,
  SCENE_LINK_STYLES,
  SCENE_MENTION_VARIANTS,
  sceneLinkDisplayHost,
  sceneLinkFromText,
  sceneMentionVariantOf,
  type SceneLinkStyle,
  type SceneMentionLook,
} from '@meeshy/shared/utils/scene-sticker-style';
import { STORY_LIMITS } from '@meeshy/shared/utils/story-limits';

import { TEXT_EFFECTS, type StoryTextEffect } from '@/lib/canvas/text-effect';

import { currentStudioPage, withPage, withTextLayer, type StudioDraft } from './studio';
import { pageTextCount, type StudioPage } from './studio-page';
import { studioLinkAddress } from './studio-piece-fields';
import { IDENTITY_POSE } from './studio-pose';
import { mentionOfLayer, newTextLayer, nextTextLayerId, STUDIO_TEXT_STYLES, type StudioLink, type StudioTextLayer } from './studio-text';

/**
 * **POSER, MODIFIER ET FAIRE CHANGER DE FORME UN LIEN OU UNE MENTION**
 * (#26804, #26805, #26806) — des lois PURES sur le brouillon : chaque geste
 * est UN changement, donc UN pas d'historique. Les formes, leur ordre et la
 * reconnaissance d'une adresse sont à la loi partagée
 * (`@meeshy/shared/utils/scene-sticker-style`) ; ici ne vit que l'endroit où
 * elles s'écrivent.
 */

/** Une taille de police plus petite que celle d'un texte : un badge, pas un titre (`SceneMentionPose` iOS). */
const MENTION_FONT_SIZE = 64;
const MENTION_FIRST_Y = 0.62;
const MENTION_STEP_Y = 0.06;
const MENTION_ROWS = 5;

/* ── LES LIENS ────────────────────────────────────────────────────────────── */

/** Le lien d'une adresse — `null` si elle ne s'ouvrirait pas. Une adresse
 * DIRECTE de publication Meeshy en porte la marque (#26806) : elle se dessine
 * en carte, et rien de la publication ne voyage. */
export function studioLinkOf(url: string, templateId: SceneLinkStyle = SCENE_LINK_STYLES[0]): StudioLink | null {
  if (!isSafeSceneLinkUrl(url)) return null;
  const link: StudioLink = { templateId, slots: { [SCENE_LINK_URL_SLOT]: url, [SCENE_LINK_HOST_SLOT]: sceneLinkDisplayHost(url) } };
  const target = contentLinkTarget(url);
  return target?.kind === 'content' ? studioLinkOfTarget(link, target) : link;
}

/** Le même lien, une fois connue la publication qu'il désigne. */
export function studioLinkOfTarget(link: StudioLink, target: ContentPathTarget): StudioLink {
  return { ...link, slots: sceneContentSlots({ origin: new URL(studioLinkAddress(link)).origin, type: target.type ?? 'POST', postId: target.postId }) };
}

/** Le jeton d'un lien SUIVI (`/l/<jeton>`), que seule la passerelle résout. */
export function trackedTokenOf(link: StudioLink): string | null {
  const target = contentLinkTarget(studioLinkAddress(link));
  return target?.kind === 'tracked' ? target.token : null;
}

export const studioLinkHost = (link: StudioLink): string => sceneLinkDisplayHost(studioLinkAddress(link));

const linkedLayer = (layer: StudioTextLayer, link: StudioLink): StudioTextLayer => ({ ...layer, text: studioLinkAddress(link), link });

const linkCount = (page: StudioPage): number => page.texts.length - pageTextCount(page);

export const studioLinkRefused = (draft: StudioDraft): boolean => linkCount(currentStudioPage(draft)) >= STORY_LIMITS.maxStickersPerScene;

/** Un objet se pose À LA PLACE de l'invite : un texte vide sous lui n'a plus de raison d'être. */
const withPosedLayer = (draft: StudioDraft, layer: StudioTextLayer): StudioDraft =>
  withPage(draft, draft.currentPage, (page) => ({ ...page, texts: [...page.texts.filter((other) => other.text.trim() !== ''), layer], selected: layer.id }));

const nextLayerId = (draft: StudioDraft): string => nextTextLayerId(draft.pages.flatMap((page) => page.texts));

export function withPosedLink(draft: StudioDraft, link: StudioLink, language: string): StudioDraft {
  if (studioLinkRefused(draft)) return draft;
  return withPosedLayer(draft, linkedLayer(newTextLayer({ id: nextLayerId(draft), language }), link));
}

export const withLinkReplaced = (draft: StudioDraft, id: string, link: StudioLink): StudioDraft => withTextLayer(draft, id, (layer) => linkedLayer(layer, link));

/** La publication d'un lien suivi, connue APRÈS la pose — tant que l'objet porte
 * encore cette adresse, et dans la forme choisie depuis. */
export function withResolvedLink(draft: StudioDraft, id: string, address: string, target: ContentPathTarget): StudioDraft {
  const page = draft.pages.find((candidate) => candidate.texts.some((layer) => layer.id === id && layer.link !== undefined && studioLinkAddress(layer.link) === address));
  if (page === undefined) return draft;
  return withPage(draft, page.id, (current) => ({
    ...current,
    texts: current.texts.map((layer) => (layer.id === id && layer.link !== undefined ? linkedLayer(layer, studioLinkOfTarget(layer.link, target)) : layer)),
  }));
}

const layerOf = (draft: StudioDraft, id: string): StudioTextLayer | undefined => currentStudioPage(draft).texts.find((layer) => layer.id === id);

/** **LA FIN D'UNE SAISIE** (#26804) — un texte qui EST une adresse devient le
 * lien, au même endroit ; tout autre texte rend le MÊME brouillon. */
export function withTypedLink(draft: StudioDraft, id: string): StudioDraft {
  const layer = layerOf(draft, id);
  if (layer === undefined || layer.link !== undefined || studioLinkRefused(draft)) return draft;
  const typed = sceneLinkFromText(layer.text);
  const link = typed === null ? null : studioLinkOf(typed.url);
  if (link === null) return draft;
  return withTextLayer(draft, id, (text) => ({
    ...linkedLayer(newTextLayer({ id: text.id, language: text.language }), link),
    pose: text.pose,
    ...(text.timing !== undefined ? { timing: text.timing } : {}),
  }));
}

/* ── LES MENTIONS ─────────────────────────────────────────────────────────── */

export type StudioPerson = { readonly id: string; readonly username: string };

const mentionLookOf = (layer: StudioTextLayer): SceneMentionLook => ({
  textStyle: layer.style,
  textColor: layer.color,
  backgroundHex: layer.background,
  frameShape: layer.frame?.shape ?? null,
  frameBorderWidth: layer.frame?.borderWidth ?? null,
  frameBorderColor: layer.frame?.borderColor ?? null,
  textEffect: layer.effect,
});

const oneOf = <T extends string>(table: readonly T[], value: string | null, fallback: T): T => table.find((candidate) => candidate === value) ?? fallback;

const withMentionLook = (layer: StudioTextLayer, look: SceneMentionLook): StudioTextLayer => ({
  ...layer,
  style: oneOf(STUDIO_TEXT_STYLES, look.textStyle, 'bold'),
  effect: oneOf<StoryTextEffect | 'none'>(TEXT_EFFECTS, look.textEffect, 'none'),
  color: look.textColor ?? 'FFFFFF',
  background: look.backgroundHex,
  frame: {
    shape: look.frameShape ?? 'rounded',
    ...(look.frameBorderWidth !== null ? { borderWidth: look.frameBorderWidth } : {}),
    ...(look.frameBorderColor !== null ? { borderColor: look.frameBorderColor } : {}),
  },
});

/** Poser la mention d'une personne — un badge par personne et par scène : la
 * choisir encore change l'apparence du sien (`SceneMentionPose` iOS). */
export function withPosedMention(draft: StudioDraft, person: StudioPerson, variant: string, language: string): StudioDraft {
  const look = (SCENE_MENTION_VARIANTS.find((candidate) => candidate.id === variant) ?? SCENE_MENTION_VARIANTS[0]).look;
  const page = currentStudioPage(draft);
  const badge = page.texts.find((layer) => mentionOfLayer(layer)?.userId === person.id);
  if (badge !== undefined) {
    return withPage(draft, page.id, (current) => ({ ...current, selected: badge.id, texts: current.texts.map((layer) => (layer.id === badge.id ? withMentionLook(layer, look) : layer)) }));
  }
  if (pageTextCount(page) >= STORY_LIMITS.maxTextsPerScene) return draft;
  const row = page.texts.filter((layer) => layer.text.startsWith('@')).length % MENTION_ROWS;
  const layer: StudioTextLayer = {
    ...newTextLayer({ id: nextLayerId(draft), language, text: `@${person.username}` }),
    fontSize: MENTION_FONT_SIZE,
    pose: { ...IDENTITY_POSE, y: MENTION_FIRST_Y + row * MENTION_STEP_Y },
    mention: { userId: person.id, username: person.username },
  };
  return withPosedLayer(draft, withMentionLook(layer, look));
}

/* ── CHANGER DE FORME ─────────────────────────────────────────────────────── */

/** La forme portée (`link.card`, `mention.brand`…) — `null` pour un texte, qui n'en a pas ; une mention dont
 * l'auteur a changé les couleurs à la main n'est d'aucune variante. */
export function pieceFormOf(layer: StudioTextLayer): string | null {
  if (layer.link !== undefined) return layer.link.templateId;
  const variant = mentionOfLayer(layer) === null ? null : sceneMentionVariantOf(mentionLookOf(layer));
  return variant === null ? null : `mention.${variant.id}`;
}

/** Cet objet a-t-il d'autres formes ? Un lien et une mention, oui. */
export const pieceRestyles = (layer: StudioTextLayer): boolean => layer.link !== undefined || mentionOfLayer(layer) !== null;

/** Le DOUBLE TOUCHER et « Changer de style » — le même brouillon quand l'objet n'a qu'une forme. */
export function withRestyledPiece(draft: StudioDraft, id: string): StudioDraft {
  const layer = layerOf(draft, id);
  if (layer === undefined || !pieceRestyles(layer)) return draft;
  return withTextLayer(draft, id, (piece) =>
    piece.link !== undefined
      ? { ...piece, link: { ...piece.link, templateId: nextSceneLinkStyle(piece.link.templateId) } }
      : withMentionLook(piece, nextSceneMentionVariant(mentionLookOf(piece)).look),
  );
}
