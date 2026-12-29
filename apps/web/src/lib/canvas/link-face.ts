import { isSafeSceneLinkUrl, SCENE_LINK_URL_SLOT } from '@meeshy/shared/utils/scene-link';
import { SCENE_LINK_HOST_SLOT } from '@meeshy/shared/utils/scene-content-card';
import { SCENE_LINK_STYLES, sceneLinkDisplayHost, type SceneLinkStyle } from '@meeshy/shared/utils/scene-sticker-style';

/**
 * **CE QU'UN LIEN POSÉ SUR UNE SCÈNE MONTRE** (#25082, #26804) — sa forme, le
 * titre de la page et l'hôte. L'adresse entière ne se dessine jamais : elle
 * serait illisible, et l'hôte dit déjà où l'on va. Miroir
 * `StickerTemplates+Link.swift` et `+LinkStyles.swift`.
 *
 * L'hôte montré est RELU dans l'adresse quand elle est sûre : une charge qui
 * écrirait `linkHost: meeshy.me` au-dessus d'une autre adresse mentirait sur la
 * destination du toucher.
 */
export type SceneLinkFace = { readonly form: SceneLinkStyle; readonly host: string; readonly title?: string };

export type SceneStickerPayload = Readonly<Record<string, unknown>>;

/** `SceneLink.titleSlot` (iOS) — la loi partagée ne nomme pas encore cet emplacement. */
export const SCENE_LINK_TITLE_SLOT = 'linkTitle';

const LINK_FAMILY = 'link.';
const TITLE_LIMIT = 48;
const PLACE_CARD_TEMPLATE = 'location.card';

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const slotsOf = (payload: SceneStickerPayload): SceneStickerPayload =>
  typeof payload.slots === 'object' && payload.slots !== null ? (payload.slots as SceneStickerPayload) : {};

const templateOf = (payload: SceneStickerPayload): string => (typeof payload.templateId === 'string' ? payload.templateId : '');

const isLinkStyle = (templateId: string): templateId is SceneLinkStyle => (SCENE_LINK_STYLES as readonly string[]).includes(templateId);

/** L'adresse que le toucher peut ouvrir ; `null` : pas un lien, ou une adresse refusée. */
export function sceneLinkAddress(payload: SceneStickerPayload): string | null {
  if (!templateOf(payload).startsWith(LINK_FAMILY)) return null;
  const url = slotsOf(payload)[SCENE_LINK_URL_SLOT];
  return typeof url === 'string' && isSafeSceneLinkUrl(url) ? url : null;
}

/** `null` : une forme que ce lecteur ne dessine pas, son repli 🔗 reste. */
export function linkFaceOf(payload: SceneStickerPayload): SceneLinkFace | null {
  const form = templateOf(payload);
  if (!isLinkStyle(form)) return null;
  const slots = slotsOf(payload);
  const address = sceneLinkAddress(payload);
  const host = address === null ? textOf(slots[SCENE_LINK_HOST_SLOT]) : sceneLinkDisplayHost(address);
  if (host === '') return null;
  const title = boundedTitle(textOf(slots[SCENE_LINK_TITLE_SLOT]));
  return { form, host, ...(title === '' || title === host ? {} : { title }) };
}

const boundedTitle = (title: string): string => {
  const signs = [...title];
  return signs.length <= TITLE_LIMIT ? title : `${signs.slice(0, TITLE_LIMIT - 1).join('')}…`;
};

/** La carte d'un lieu posé en sticker (`location.card`, miroir `StickerTemplates+LocationCard.swift`). */
export type ScenePlaceCard = { readonly name: string; readonly detail?: string };

export function placeCardOf(payload: SceneStickerPayload): ScenePlaceCard | null {
  if (templateOf(payload) !== PLACE_CARD_TEMPLATE) return null;
  const slots = slotsOf(payload);
  const name = textOf(slots.placeName);
  const detail = textOf(slots.placeDetail);
  if (name === '') return null;
  return { name, ...(detail === '' ? {} : { detail }) };
}

/** Le lecteur redessine ce sticker lui-même : un lien, une publication ou un lieu — ni image, ni emoji. */
export const isDrawnSticker = (payload: SceneStickerPayload): boolean =>
  sceneLinkAddress(payload) !== null || linkFaceOf(payload) !== null || placeCardOf(payload) !== null;
