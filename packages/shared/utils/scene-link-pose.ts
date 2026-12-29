/**
 * UN LIEN SE POSE À UNE TAILLE QUI TIENT DANS LA SCÈNE (#26804) — la carte de lien se
 * mesure sur son texte : au titre d'une page ordinaire, elle ferait deux fois la largeur de
 * la scène. L'échelle de pose est la même sur les trois clients, et elle voyage dans le
 * sticker : tous les lecteurs montrent la même taille.
 *
 * Miroirs, mêmes vecteurs (`fixtures/scene-sticker/scene-sticker.vectors.json`) :
 * `SceneLink.posedScale` (MeeshySDK) et `SceneLinkPose.scale` (`:core:model`).
 *
 * Une ESTIMATION du texte suffit : l'auteur pince ensuite comme il veut.
 */

import { isSceneContentLink, SCENE_LINK_HOST_SLOT } from './scene-content-card.js';

type LinkSlots = Readonly<Record<string, unknown>>;

export const SCENE_LINK_TITLE_SLOT = 'linkTitle' as const;

/** Ce que le DESSIN montre d'un titre ; l'emplacement le garde entier. */
export const SCENE_LINK_TITLE_LIMIT = 28;

const SCENE_WIDTH = 1080;
const WIDEST_SHARE = 0.86;
const STICKER_SIDE = 140;
/** La carte, la plus large des six formes, comptée en corps : marges, tuile et espace, puis ses lettres. */
const CARD_FIXED_BODIES = 2.79;
const TITLE_BODIES_PER_CHAR = 0.42;
const HOST_BODIES_PER_CHAR = 0.28;

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const lengthOf = (text: string): number => [...text].length;

/** Le titre montré, coupé à la borne ; `null` : la page n'en a pas, ou il répète l'hôte. */
export function sceneLinkShownTitle(slots: LinkSlots): string | null {
  const title = textOf(slots[SCENE_LINK_TITLE_SLOT]);
  if (title === '' || title === textOf(slots[SCENE_LINK_HOST_SLOT])) return null;
  const signs = [...title];
  return signs.length <= SCENE_LINK_TITLE_LIMIT ? title : `${signs.slice(0, SCENE_LINK_TITLE_LIMIT - 1).join('')}…`;
}

/** L'échelle de pose : 1 tant que la carte tient dans la scène ; une publication a sa taille à elle. */
export function sceneLinkPosedScale(slots: LinkSlots): number {
  if (isSceneContentLink(slots)) return 1;
  const host = textOf(slots[SCENE_LINK_HOST_SLOT]);
  const heading = lengthOf(sceneLinkShownTitle(slots) ?? host) * TITLE_BODIES_PER_CHAR;
  const bodies = CARD_FIXED_BODIES + Math.max(heading, lengthOf(host) * HOST_BODIES_PER_CHAR);
  return Math.min(1, (WIDEST_SHARE * SCENE_WIDTH) / (STICKER_SIDE * bodies));
}
