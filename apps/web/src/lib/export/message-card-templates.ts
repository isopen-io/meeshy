import {
  CARD_PALETTES,
  CARD_PALETTE_IDS,
  CARD_STORY_FONTS,
  CARD_TYPEFACES,
  CARD_TYPEFACE_IDS,
  type CardFont,
  type CardPalette,
  type CardPaletteId,
  type CardTypeface,
  type CardTypefaceId,
} from '@meeshy/shared/utils/card-templates';

/**
 * **LES TEMPLATES D'UNE CARTE D'EXPORT** — des centaines de cartes, composées
 * de trois dimensions indépendantes plutôt que dessinées une à une :
 *
 *  - la PALETTE — le fond, ses encres, l'accent et le filigrane ;
 *  - la TYPOGRAPHIE — la police de la réponse et celle de la citation ;
 *  - la LIAISON — la façon dont la question mène à la réponse : l'orbite
 *    « ——— ○ ——— », un filet, de grands guillemets, une flèche de réponse,
 *    deux bulles de conversation, un fil qui descend, le seul silence, trois
 *    points, un losange entre deux filets, l'astérisme « ⁂ » ou un double filet.
 *
 * 14 palettes × 8 typographies × 11 liaisons = 1 232 templates, chacun nommé
 * par un identifiant STABLE `palette.typographie.liaison` : c'est lui que le
 * compteur d'usage (`message-card-usage.ts`) compte, et lui que le format par
 * défaut retient. Ajouter une palette ajoute 88 templates sans toucher aux
 * autres ; en renommer une casserait les compteurs — on n'en renomme pas.
 *
 * LES PALETTES ET LES TYPOGRAPHIES VIVENT DANS `@meeshy/shared/utils/card-templates`
 * (#21063) : la passerelle habille de la même table la carte-image d'aperçu d'un
 * contenu. Leurs polices sont celles des stories (`story-fonts.ts`, OFL/Apache,
 * latin), écrites là-bas par leur nom ; le témoin `message-card-templates.test.ts`
 * tient chaque nom égal à la table des stories.
 */

/** La pile native, écrite pour un `CanvasRenderingContext2D` : `var(--font-native)` n'a aucun sens hors CSS. */
export const CANVAS_NATIVE_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

export { CARD_PALETTES, CARD_PALETTE_IDS, CARD_STORY_FONTS, CARD_TYPEFACES, CARD_TYPEFACE_IDS };
export type { CardFont, CardPalette, CardPaletteId, CardTypeface, CardTypefaceId };

export const CARD_LINKS = ['orbite', 'filet', 'guillemets', 'fleche', 'bulles', 'fil', 'silence', 'points', 'losange', 'asterisme', 'double'] as const;

export type CardLinkId = (typeof CARD_LINKS)[number];

export type MessageCardTemplateId = `${CardPaletteId}.${CardTypefaceId}.${CardLinkId}`;

export type MessageCardTemplate = {
  readonly id: MessageCardTemplateId;
  readonly palette: CardPalette;
  readonly paletteId: CardPaletteId;
  readonly typeface: CardTypeface;
  readonly typefaceId: CardTypefaceId;
  readonly link: CardLinkId;
};

export const templateIdOf = (parts: { readonly palette: CardPaletteId; readonly typeface: CardTypefaceId; readonly link: CardLinkId }): MessageCardTemplateId =>
  `${parts.palette}.${parts.typeface}.${parts.link}`;

const isPalette = (value: string): value is CardPaletteId => Object.hasOwn(CARD_PALETTES, value);
const isTypeface = (value: string): value is CardTypefaceId => Object.hasOwn(CARD_TYPEFACES, value);
const isLink = (value: string): value is CardLinkId => (CARD_LINKS as readonly string[]).includes(value);

/** Lit un identifiant venu du stockage : `null` s'il ne nomme aucun template (renommé, abîmé). */
export function parseTemplateId(value: unknown): MessageCardTemplateId | null {
  if (typeof value !== 'string') return null;
  const [palette = '', typeface = '', link = '', ...rest] = value.split('.');
  if (rest.length > 0 || !isPalette(palette) || !isTypeface(typeface) || !isLink(link)) return null;
  return templateIdOf({ palette, typeface, link });
}

export function templateOf(id: MessageCardTemplateId): MessageCardTemplate {
  const [palette, typeface, link] = id.split('.') as [CardPaletteId, CardTypefaceId, CardLinkId];
  return { id, palette: CARD_PALETTES[palette], paletteId: palette, typeface: CARD_TYPEFACES[typeface], typefaceId: typeface, link };
}

export const ALL_TEMPLATE_IDS: readonly MessageCardTemplateId[] = CARD_PALETTE_IDS.flatMap((palette) =>
  CARD_TYPEFACE_IDS.flatMap((typeface) => CARD_LINKS.map((link) => templateIdOf({ palette, typeface, link }))),
);

/** La vitrine d'un appareil qui n'a encore rien exporté : un template par caractère. */
export const FEATURED_TEMPLATE_IDS: readonly MessageCardTemplateId[] = [
  'aurore.rond.orbite',
  'editorial.didone.guillemets',
  'manuscrit.plume.fil',
  'minuit.affiche.fleche',
  'neige.systeme.bulles',
  'lagon.futur.filet',
];

export const DEFAULT_TEMPLATE_ID: MessageCardTemplateId = 'aurore.rond.orbite';

/** Un template tiré au hasard — `random` injecté pour que le témoin le fixe. */
export function randomTemplateId(random: () => number = Math.random): MessageCardTemplateId {
  const index = Math.min(ALL_TEMPLATE_IDS.length - 1, Math.floor(random() * ALL_TEMPLATE_IDS.length));
  return ALL_TEMPLATE_IDS[index] ?? DEFAULT_TEMPLATE_ID;
}

/** La chaîne `font` d'un contexte 2D — la famille embarquée puis la pile native, jamais un générique. */
export function canvasFont(font: CardFont, sizePx: number): string {
  const family = font.family === null ? CANVAS_NATIVE_STACK : `"${font.family}", ${CANVAS_NATIVE_STACK}`;
  return `${font.style === 'italic' ? 'italic ' : ''}${font.weight} ${Math.round(sizePx)}px ${family}`;
}

/** La police des grands guillemets de la liaison « guillemets » — une didone, quelle que soit la typographie. */
export const GUILLEMET_FONT: CardFont = CARD_STORY_FONTS.elegant;

/** Les polices qu'un template PEINT — celles que la peinture doit attendre avant de figer l'image. */
export function templateFonts(template: MessageCardTemplate): readonly CardFont[] {
  const fonts = [template.typeface.replyFont, template.typeface.quoteFont, ...(template.link === 'guillemets' ? [GUILLEMET_FONT] : [])];
  return fonts.filter((font, i) => font.family !== null && fonts.findIndex((other) => other.family === font.family && other.weight === font.weight) === i);
}
