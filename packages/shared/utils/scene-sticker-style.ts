/**
 * LES FORMES D'UN STICKER DE SCÈNE (#26804, #26805) — un lien et une mention posés sur une
 * scène changent d'apparence au double toucher, dans le même ordre sur les trois clients.
 *
 * Miroirs, mêmes vecteurs (`fixtures/scene-sticker/scene-sticker.vectors.json`) :
 * `SceneStickerStyle.swift` (MeeshySDK) et `SceneStickerStyle.kt` (`:core:model`).
 *
 * - Un LIEN change de gabarit (`link.*`) : son adresse, sa place et son échelle ne bougent
 *   pas. Un lecteur qui ne connaît pas une forme rend son repli 🔗.
 * - Une MENTION est un texte de scène qui porte `referenceUserId` : ses variantes ne
 *   touchent que des attributs de texte que tous les lecteurs savent déjà peindre. Pas de
 *   fond « verre » : le web ne le peint pas, la mention y perdrait son étiquette.
 */

import { isSafeSceneLinkUrl, SCENE_LINK_URL_MAX_LENGTH } from './scene-link.js';

export const SCENE_LINK_STYLES = [
  'link.card',
  'link.pill',
  'link.button',
  'link.outline',
  'link.dark',
  'link.note',
] as const;
export type SceneLinkStyle = (typeof SCENE_LINK_STYLES)[number];

/** La forme suivante ; une forme inconnue revient à la première. */
export function nextSceneLinkStyle(templateId: string): SceneLinkStyle {
  const index = (SCENE_LINK_STYLES as readonly string[]).indexOf(templateId);
  return SCENE_LINK_STYLES[(index + 1) % SCENE_LINK_STYLES.length] ?? SCENE_LINK_STYLES[0];
}

/** Un lien reconnu : l'adresse à ouvrir, et l'hôte à lire (minuscules, sans `www.`). */
export type SceneTypedLink = { readonly url: string; readonly host: string };

/**
 * Les extensions qu'un domaine tapé SANS schéma ni `www.` doit porter. Une liste, parce que
 * « photo.jpg » ou « readme.md » ont la forme d'un domaine : on préfère laisser un texte
 * tel quel que le changer en lien à tort. `md` en est absent pour cette raison.
 */
export const SCENE_LINK_BARE_TLDS: ReadonlySet<string> = new Set(
  (
    'com net org edu gov int io me ai app dev co tv fm gg xyz info biz shop store blog site online tech cloud live ' +
    'news world life studio design art music video photo page link click space fun club social network media agency ' +
    'africa paris eu fr be ch lu mc ca us uk ie de at es pt it nl dk se no fi is pl cz sk hu ro bg gr tr ru ua ' +
    'cm ci sn ma dz tn ng gh ke za cd cg ga bj tg ml bf ne rw eg sa ae il in cn jp kr id th vn my sg hk tw ph ' +
    'au nz mx br ar cl pe uy ve ec cu do ht re gp mq gf nc pf mu mg'
  ).split(' '),
);

const EXPLICIT_WEB = /^https?:\/\//i;
const BARE_HOST = /^((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+)([a-z]{2,})(?::\d{1,5})?(?:[/?#].*)?$/i;

/**
 * Le texte ENTIER est-il un lien ? `null` sinon. Une phrase qui en contient un reste une
 * phrase : on ne remplace jamais ce que l'auteur a écrit autour.
 */
export function sceneLinkFromText(text: string): SceneTypedLink | null {
  const typed = text.trim();
  if (typed === '' || typed.length > SCENE_LINK_URL_MAX_LENGTH || /\s/.test(typed)) return null;
  const url = EXPLICIT_WEB.test(typed) ? typed : bareAddress(typed);
  if (url === null || !isSafeSceneLinkUrl(url)) return null;
  return { url, host: sceneLinkDisplayHost(url) };
}

export function sceneLinkDisplayHost(url: string): string {
  return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
}

function bareAddress(typed: string): string | null {
  const match = BARE_HOST.exec(typed);
  if (match === null) return null;
  const [, labels = '', tld = ''] = match;
  const startsWithWww = /^www\../i.test(labels);
  return startsWithWww || SCENE_LINK_BARE_TLDS.has(tld.toLowerCase()) ? `https://${typed}` : null;
}

/** Les attributs de texte qu'une variante de mention fixe ; `null` : l'attribut est absent. */
export type SceneMentionLook = {
  readonly textStyle: string | null;
  readonly textColor: string | null;
  readonly backgroundHex: string | null;
  readonly frameShape: string | null;
  readonly frameBorderWidth: number | null;
  readonly frameBorderColor: string | null;
  readonly textEffect: string | null;
};

export type SceneMentionVariant = { readonly id: string; readonly look: SceneMentionLook };

const plainLook = { frameBorderWidth: null, frameBorderColor: null, textEffect: null } as const;

/** `brand` est l'apparence qu'une mention avait avant les variantes : rien ne change à l'ouverture. */
export const SCENE_MENTION_VARIANTS: readonly [SceneMentionVariant, ...SceneMentionVariant[]] = [
  { id: 'brand', look: { ...plainLook, textStyle: 'bold', textColor: 'FFFFFF', backgroundHex: '6366F1', frameShape: 'rounded' } },
  { id: 'light', look: { ...plainLook, textStyle: 'bold', textColor: '4338CA', backgroundHex: 'FFFFFF', frameShape: 'pill' } },
  { id: 'dark', look: { ...plainLook, textStyle: 'bold', textColor: 'FFFFFF', backgroundHex: '111827', frameShape: 'pill' } },
  {
    id: 'outline',
    look: { ...plainLook, textStyle: 'bold', textColor: 'FFFFFF', backgroundHex: null, frameShape: 'pill', frameBorderWidth: 4, frameBorderColor: 'FFFFFF' },
  },
  { id: 'neon', look: { ...plainLook, textStyle: 'neon', textColor: 'FFFFFF', backgroundHex: null, frameShape: 'rounded', textEffect: 'neonPink' } },
  { id: 'note', look: { ...plainLook, textStyle: 'note', textColor: '1F2937', backgroundHex: 'FBBF24', frameShape: 'rectangle' } },
];

const hexKey = (hex: string | null): string => (hex ?? '').replace(/^#/, '').toUpperCase();

/** Ce que l'œil distingue : une absence et sa valeur par défaut se lisent pareil. */
const lookKey = (look: SceneMentionLook): string => {
  const width = look.frameBorderWidth ?? 0;
  return [
    look.textStyle ?? '',
    hexKey(look.textColor),
    hexKey(look.backgroundHex),
    look.frameShape ?? 'rounded',
    width > 0 ? `${width}:${hexKey(look.frameBorderColor ?? 'FFFFFF')}` : '',
    look.textEffect === 'none' ? '' : (look.textEffect ?? ''),
  ].join('|');
};

const mentionVariantIndex = (look: SceneMentionLook): number => {
  const key = lookKey(look);
  return SCENE_MENTION_VARIANTS.findIndex((variant) => lookKey(variant.look) === key);
};

/** La variante que porte une mention ; `null` si l'auteur l'a retouchée à la main. */
export function sceneMentionVariantOf(look: SceneMentionLook): SceneMentionVariant | null {
  return SCENE_MENTION_VARIANTS[mentionVariantIndex(look)] ?? null;
}

/** La variante suivante ; une apparence retouchée à la main revient à la première. */
export function nextSceneMentionVariant(look: SceneMentionLook): SceneMentionVariant {
  return SCENE_MENTION_VARIANTS[(mentionVariantIndex(look) + 1) % SCENE_MENTION_VARIANTS.length] ?? SCENE_MENTION_VARIANTS[0];
}
