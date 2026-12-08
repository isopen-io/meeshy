/**
 * COPIER UN STICKER SANS PERDRE CE QU'IL VEUT DIRE (#22809).
 *
 * Deux objets, et la raison de leur séparation :
 * - le LIEN DE COPIE (`meeshy-sticker:cat.instants.heure-cadran?time=18%3A42`)
 *   est ce que « Copier » dépose dans le presse-papier, à côté de l'image :
 *   collé dans Meeshy, il redevient le MÊME sticker, avec ses valeurs
 *   (l'heure, le lieu, le message d'un Instant) ; collé ailleurs, c'est un
 *   texte lisible qui ne casse rien ;
 * - la SÉMANTIQUE GARDÉE (`StickerSemantics`) voyage avec un sticker rangé
 *   dans « Mes stickers » : son gabarit et ses valeurs, son humeur, sa
 *   catégorie et ses mots-clés dans chaque langue où on les connaît. Un
 *   sticker copié reste ainsi TROUVABLE par le sens, même si le catalogue qui
 *   l'a décrit change ou disparaît.
 *
 * Les bornes sont celles de la passerelle pour un sticker de message
 * (`services/stickers/messageSticker.ts`) : un lien qui les franchit ne se
 * colle pas, et une sémantique qui les franchit est refusée champ par champ.
 *
 * @see schema.prisma — `UserSticker.semantics`
 */
import type { MessageSticker } from './message-sticker.js';
import {
  STICKER_CATALOGUE_LANGUAGES,
  isStickerDuoRole,
  isStickerMood,
  type StickerCatalogueLanguage,
  type StickerDuo,
  type StickerMood,
} from './sticker-catalogue.js';

export const STICKER_COPY_SCHEME = 'meeshy-sticker:';

export const STICKER_SEMANTICS_LIMITS = {
  maxTemplateIdLength: 64,
  maxSlots: 8,
  maxSlotKeyLength: 32,
  maxSlotValueLength: 200,
  maxCategoryLength: 40,
  maxKeywordsPerLanguage: 24,
  maxKeywordLength: 60,
  maxTitleLength: 80,
} as const;

const L = STICKER_SEMANTICS_LIMITS;
const TEMPLATE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/i;
const SLOT_KEY_PATTERN = /^[a-z][a-zA-Z0-9]*$/;
const CATEGORY_PATTERN = /^[a-z0-9-]+$/;

/** Ce qu'on a répondu à un sticker pour en construire un nouveau (#22982). */
export const STICKER_REPLY_KINDS = ['text', 'emoji', 'sticker', 'image', 'video'] as const;
export type StickerReplyKind = (typeof STICKER_REPLY_KINDS)[number];
export const isStickerReplyKind = (value: unknown): value is StickerReplyKind =>
  typeof value === 'string' && (STICKER_REPLY_KINDS as readonly string[]).includes(value);

/**
 * Un sticker CONSTRUIT sur l'appareil à partir d'un sticker et de sa réponse
 * (#22982) : le genre de la réponse et le gabarit d'origine quand il en a un.
 * Aucun nom d'auteur : un texte libre que personne ne relit ne se garde pas.
 */
export type StickerComposition = {
  readonly replyKind: StickerReplyKind;
  readonly originTemplateId?: string;
};

export type StickerSemantics = {
  readonly templateId?: string;
  readonly slots?: Readonly<Record<string, string>>;
  readonly mood?: StickerMood;
  readonly category?: string;
  readonly keywords?: Partial<Readonly<Record<StickerCatalogueLanguage, readonly string[]>>>;
  readonly titles?: Partial<Readonly<Record<StickerCatalogueLanguage, string>>>;
  readonly duo?: StickerDuo;
  readonly composition?: StickerComposition;
};

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const cleanText = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' || trimmed.length > max ? null : trimmed;
};

function parseTemplateId(value: unknown): string | null {
  const id = cleanText(value, L.maxTemplateIdLength);
  return id !== null && TEMPLATE_ID_PATTERN.test(id) ? id : null;
}

function parseSlots(value: unknown): Readonly<Record<string, string>> | null {
  if (!isRecord(value)) return null;
  const entries = Object.entries(value).flatMap(([key, raw]) => {
    if (key.length > L.maxSlotKeyLength || !SLOT_KEY_PATTERN.test(key)) return [];
    const text = cleanText(raw, L.maxSlotValueLength);
    return text === null ? [] : [[key, text] as const];
  });
  return entries.length === 0 ? null : Object.fromEntries(entries.slice(0, L.maxSlots));
}

function perLanguage<T>(value: unknown, read: (raw: unknown) => T | null): Partial<Record<StickerCatalogueLanguage, T>> | null {
  if (!isRecord(value)) return null;
  const entries = STICKER_CATALOGUE_LANGUAGES.flatMap((lang) => {
    const parsed = read(value[lang]);
    return parsed === null ? [] : [[lang, parsed] as const];
  });
  return entries.length === 0 ? null : Object.fromEntries(entries);
}

function parseDuo(value: unknown): StickerDuo | null {
  if (!isRecord(value)) return null;
  const key = cleanText(value['key'], L.maxCategoryLength);
  const role = value['role'];
  return key !== null && CATEGORY_PATTERN.test(key) && isStickerDuoRole(role) ? { key, role } : null;
}

function parseComposition(value: unknown): StickerComposition | null {
  if (!isRecord(value) || !isStickerReplyKind(value['replyKind'])) return null;
  const originTemplateId = parseTemplateId(value['originTemplateId']);
  return { replyKind: value['replyKind'], ...(originTemplateId === null ? {} : { originTemplateId }) };
}

const readKeywords = (raw: unknown): readonly string[] | null => {
  if (!Array.isArray(raw)) return null;
  const kept = [...new Set(raw.flatMap((item) => {
    const text = cleanText(item, L.maxKeywordLength);
    return text === null ? [] : [text.toLowerCase()];
  }))].slice(0, L.maxKeywordsPerLanguage);
  return kept.length === 0 ? null : kept;
};

/**
 * Relit une sémantique venue d'ailleurs (le client, la base) : chaque champ
 * hors borne est OMIS, jamais tronqué — une sémantique partielle reste utile,
 * une sémantique faussée tromperait la recherche. `null` : rien d'utilisable.
 */
export function parseStickerSemantics(input: unknown): StickerSemantics | null {
  if (!isRecord(input)) return null;
  const templateId = parseTemplateId(input['templateId']);
  const slots = parseSlots(input['slots']);
  const mood = isStickerMood(input['mood']) ? input['mood'] : null;
  const category = cleanText(input['category'], L.maxCategoryLength);
  const keywords = perLanguage(input['keywords'], readKeywords);
  const titles = perLanguage(input['titles'], (raw) => cleanText(raw, L.maxTitleLength));
  const duo = parseDuo(input['duo']);
  const composition = parseComposition(input['composition']);
  const semantics: StickerSemantics = {
    ...(templateId === null ? {} : { templateId }),
    ...(slots === null ? {} : { slots }),
    ...(mood === null ? {} : { mood }),
    ...(category === null || !CATEGORY_PATTERN.test(category) ? {} : { category }),
    ...(keywords === null ? {} : { keywords }),
    ...(titles === null ? {} : { titles }),
    ...(duo === null ? {} : { duo }),
    ...(composition === null ? {} : { composition }),
  };
  return Object.keys(semantics).length === 0 ? null : semantics;
}

/** Le lien de copie d'un sticker à gabarit ; `null` pour un sticker qui n'en a pas (une image seule, un emoji). */
export function encodeStickerCopy(sticker: Pick<MessageSticker, 'templateId' | 'slots'>): string | null {
  const templateId = parseTemplateId(sticker.templateId);
  if (templateId === null) return null;
  const slots = sticker.slots === undefined ? null : parseSlots(sticker.slots);
  const query = slots === null ? '' : `?${Object.entries(slots).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')}`;
  return `${STICKER_COPY_SCHEME}${templateId}${query}`;
}

/**
 * Le sticker qu'un texte collé désigne. Le lien peut être entouré d'autre
 * texte (« regarde meeshy-sticker:… ») : on cherche le premier lien, on ne
 * l'exige pas seul. `null` : rien qui se colle comme sticker.
 */
export function parseStickerCopy(text: string): Pick<MessageSticker, 'templateId' | 'slots'> | null {
  const start = text.indexOf(STICKER_COPY_SCHEME);
  if (start < 0) return null;
  const link = text.slice(start + STICKER_COPY_SCHEME.length).split(/\s/)[0] ?? '';
  const [path = '', query = ''] = link.split('?');
  const templateId = parseTemplateId(path);
  if (templateId === null) return null;
  const pairs = query === '' ? [] : query.split('&').flatMap((pair) => {
    const [key = '', raw = ''] = pair.split('=');
    try {
      return [[key, decodeURIComponent(raw)] as const];
    } catch {
      return [];
    }
  });
  const slots = parseSlots(Object.fromEntries(pairs));
  return slots === null ? { templateId } : { templateId, slots };
}
