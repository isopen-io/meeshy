import type { InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { PlainMessagePiecesKey } from '@/lib/i18n-message-pieces-catalog';
import type { SceneExportCatalogKey } from '@/lib/i18n-scene-export-catalog';

/**
 * CE QU'UN MÉDIA OFFRE, DIT UNE SEULE FOIS (#25205) — l'ordre, le mot et le
 * glyphe de chaque acte, lus par le menu d'un message, celui d'une pièce, le
 * plein écran et la carte d'un post. Miroir de `MediaPieceActionLaw` et de
 * `MessageActionVerb` (iOS) : le mot est celui de l'iPhone, à la lettre.
 *
 * Dans une conversation un média se TRANSFÈRE, une publication s'ENVOIE
 * (#25759) : les deux ouvrent la feuille d'envoi, où vit « Partager », hors de
 * Meeshy (#25346). Aucune surface n'offre « Partager » au premier niveau.
 */
export type MediaActionId = 'react' | 'reply' | 'forward' | 'imager' | 'save' | 'keep' | 'postIt';

type MediaActionLabel = { readonly catalog: 'interface'; readonly labelKey: InterfaceCatalogKey } | { readonly catalog: 'pieces'; readonly labelKey: PlainMessagePiecesKey };

export const MEDIA_ACTIONS = {
  react: { catalog: 'interface', labelKey: 'media.viewer.react', glyph: 'smiley' },
  reply: { catalog: 'interface', labelKey: 'message.menu.reply', glyph: 'arrowUUpLeft' },
  forward: { catalog: 'interface', labelKey: 'message.menu.forward', glyph: 'arrowBendUpRight' },
  imager: { catalog: 'interface', labelKey: 'media.viewer.imager', glyph: 'imageSquare' },
  save: { catalog: 'interface', labelKey: 'media.viewer.save', glyph: 'downloadSimple' },
  keep: { catalog: 'pieces', labelKey: 'message.menu.keep', glyph: 'lockSimple' },
  postIt: { catalog: 'interface', labelKey: 'media.viewer.compose', glyph: 'notePencil' },
} as const satisfies Readonly<Record<MediaActionId, MediaActionLabel & { readonly glyph: string }>>;

/** Les mots du fil : une publication s'envoie, et le média qu'elle compose se sauvegarde. */
export const PUBLICATION_ACTIONS = { send: 'story.action.forward', save: 'sceneExport.menu.save' } as const satisfies {
  readonly send: InterfaceCatalogKey;
  readonly save: SceneExportCatalogKey;
};

const ORDER = Object.keys(MEDIA_ACTIONS) as readonly MediaActionId[];

/** Ce qu'une surface sait faire d'un média, dans l'ordre commun ; un acte sans effet n'y est pas (loi 4). */
export const inMediaOrder = <Item,>(offered: Readonly<Partial<Record<MediaActionId, Item | undefined>>>): readonly Item[] =>
  ORDER.flatMap((id) => {
    const item = offered[id];
    return item === undefined ? [] : [item];
  });
