import { SCENE_MENTION_VARIANTS } from '@meeshy/shared/utils/scene-sticker-style';
import { STORY_LIMITS } from '@meeshy/shared/utils/story-limits';

import { currentStudioPage, withPage, type StudioDraft } from './studio';
import { pageTextCount } from './studio-page';
import { nextLayerId, withMentionLook, withPosedLayer } from './studio-pieces';
import { IDENTITY_POSE } from './studio-pose';
import { mentionOfLayer, newTextLayer, type StudioTextLayer } from './studio-text';

/** Une taille de police plus petite que celle d'un texte : un badge, pas un titre (`SceneMentionPose` iOS). */
const MENTION_FONT_SIZE = 64;
const MENTION_FIRST_Y = 0.62;
const MENTION_STEP_Y = 0.06;
const MENTION_ROWS = 5;

export type StudioPerson = { readonly id: string; readonly username: string };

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
