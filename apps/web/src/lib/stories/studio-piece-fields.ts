import { isSafeSceneLinkUrl, SCENE_LINK_URL_SLOT } from '@meeshy/shared/utils/scene-link';
import { SCENE_LINK_STYLES, type SceneLinkStyle } from '@meeshy/shared/utils/scene-sticker-style';

import type { StudioLink, StudioMention, StudioTextFrame, StudioTextLayer } from './studio-text';

/**
 * **UN LIEN, UNE MENTION, UN CADRE : RELUS D'UNE DONNÉE LÂCHE** — un brouillon
 * persisté ou une publication servie. Fail-closed : une adresse que
 * `isSafeSceneLinkUrl` refuse, une forme inconnue ou un emplacement qui n'est
 * pas une chaîne ne font pas un lien.
 */
type Raw = Readonly<Record<string, unknown>>;

const recordOf = (value: unknown): Raw | null => (typeof value === 'object' && value !== null ? (value as Raw) : null);
const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);
const positiveOf = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined);

const isLinkStyle = (value: unknown): value is SceneLinkStyle => (SCENE_LINK_STYLES as readonly unknown[]).includes(value);

export function studioLinkFrom(value: unknown): StudioLink | null {
  const raw = recordOf(value);
  const slots = recordOf(raw?.slots);
  if (raw === null || slots === null || !isLinkStyle(raw.templateId) || !isSafeSceneLinkUrl(slots[SCENE_LINK_URL_SLOT])) return null;
  const entries = Object.entries(slots).filter((entry): entry is [string, string] => typeof entry[1] === 'string');
  return { templateId: raw.templateId, slots: Object.fromEntries(entries) };
}

export const studioLinkAddress = (link: StudioLink): string => link.slots[SCENE_LINK_URL_SLOT] ?? '';

const frameFrom = (value: unknown): StudioTextFrame | null => {
  const raw = recordOf(value);
  const shape = textOf(raw?.shape);
  if (shape === undefined) return null;
  const borderWidth = positiveOf(raw?.borderWidth);
  const borderColor = textOf(raw?.borderColor);
  return { shape, ...(borderWidth !== undefined ? { borderWidth } : {}), ...(borderColor !== undefined ? { borderColor } : {}) };
};

const mentionFrom = (value: unknown): StudioMention | null => {
  const raw = recordOf(value);
  const userId = textOf(raw?.userId);
  return userId === undefined ? null : { userId, username: textOf(raw?.username) ?? null };
};

export type StudioPieceSnapshot = { readonly fontSize?: unknown; readonly frame?: unknown; readonly mention?: unknown; readonly link?: unknown };

export function studioPieceFieldsOf(snapshot: StudioPieceSnapshot): Pick<StudioTextLayer, 'fontSize' | 'frame' | 'mention' | 'link'> {
  const fontSize = positiveOf(snapshot.fontSize);
  const frame = frameFrom(snapshot.frame);
  const mention = mentionFrom(snapshot.mention);
  const link = studioLinkFrom(snapshot.link);
  return {
    ...(fontSize !== undefined ? { fontSize } : {}),
    ...(frame !== null ? { frame } : {}),
    ...(mention !== null ? { mention } : {}),
    ...(link !== null ? { link } : {}),
  };
}
