/**
 * Sticker de message — validation d'entrée et extraction depuis `metadata` (#4823).
 *
 * Le client n'envoie JAMAIS de `metadata` brut : cette enveloppe porte des
 * champs à autorité serveur (postReplyTo, trackingLinks, résumés d'appel)
 * qu'un passthrough permettrait de forger. Les requêtes portent un champ
 * `sticker` dédié, que `parseMessageSticker` valide et que le serveur seul
 * écrit dans `metadata.sticker` — copie BLANCHIE champ par champ, jamais un
 * spread : un objet client peut porter n'importe quoi à côté des quatre clés
 * attendues, et rien de ce « à côté » ne doit atteindre la base.
 *
 * Le sticker voyage en clair, comme `location` : la pièce jointe PNG qui
 * l'accompagne suit le régime de chiffrement des médias, mais ce descripteur
 * n'est que la recette du rendu natif (gabarit + textes + mouvement).
 *
 * Miroir de `services/location/sharedPlace.ts`.
 */
import {
  MESSAGE_STICKER_ANIMATIONS,
  type MessageSticker,
  type MessageStickerAnimation,
} from '@meeshy/shared/types/message-sticker';
import {
  emojiGlyphFromStickerKey,
  emojiStickerKey,
  readStickerRef,
  stickerRefIdentity,
  type EmojiStickerRef,
  type StickerRef,
} from '@meeshy/shared/types/sticker-ref';

const TEMPLATE_ID_MAX_LENGTH = 64;
const TEMPLATE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/i;
const SLOTS_MAX_COUNT = 8;
const SLOT_KEY_MAX_LENGTH = 32;
const SLOT_KEY_PATTERN = /^[a-z][a-zA-Z0-9]*$/;
const SLOT_VALUE_MAX_LENGTH = 200;
const EMOJI_MAX_LENGTH = 16;
const STICKER_ID_PATTERN = /^[0-9a-f]{24}$/i;

const ANIMATIONS: ReadonlySet<string> = new Set(MESSAGE_STICKER_ANIMATIONS);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function trimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * Un `templateId` malformé REJETTE le sticker plutôt que d'être tronqué : c'est
 * une clé de gabarit qu'iOS résout dans son registre, et une clé tronquée ne
 * désigne rien — servir un sticker « presque bon » afficherait un gabarit vide.
 */
function parseTemplateId(value: unknown): { ok: true; value?: string } | { ok: false } {
  if (value === undefined) return { ok: true };
  const trimmed = trimmedString(value);
  if (trimmed === null) return { ok: true };
  if (trimmed.length > TEMPLATE_ID_MAX_LENGTH || !TEMPLATE_ID_PATTERN.test(trimmed)) return { ok: false };
  return { ok: true, value: trimmed };
}

/**
 * Les slots sont les TEXTES du gabarit. Une clé hors forme ou une valeur trop
 * longue rejette le sticker entier : les slots d'un gabarit sont nommés par
 * le gabarit, une clé inconnue ne peut être que forgée. Un slot vide après
 * `trim` est simplement omis ; des slots tous vides ⇒ pas de clé `slots`.
 */
function parseSlots(value: unknown): { ok: true; value?: Readonly<Record<string, string>> } | { ok: false } {
  if (value === undefined) return { ok: true };
  if (!isPlainObject(value)) return { ok: false };
  const entries = Object.entries(value);
  if (entries.length > SLOTS_MAX_COUNT) return { ok: false };

  const wellFormed = entries.every(([key, raw]) =>
    key.length <= SLOT_KEY_MAX_LENGTH && SLOT_KEY_PATTERN.test(key) &&
    typeof raw === 'string' && raw.trim().length <= SLOT_VALUE_MAX_LENGTH
  );
  if (!wellFormed) return { ok: false };

  const kept = entries.flatMap(([key, raw]) => {
    const text = typeof raw === 'string' ? raw.trim() : '';
    return text.length > 0 ? [[key, text] as const] : [];
  });
  if (kept.length === 0) return { ok: true };
  return { ok: true, value: Object.fromEntries(kept) };
}

function parseAnimation(value: unknown): { ok: true; value?: MessageStickerAnimation } | { ok: false } {
  if (value === undefined) return { ok: true };
  if (typeof value !== 'string' || !ANIMATIONS.has(value)) return { ok: false };
  return { ok: true, value: value as MessageStickerAnimation };
}

function parseEmoji(value: unknown): { ok: true; value?: string } | { ok: false } {
  if (value === undefined) return { ok: true };
  if (typeof value !== 'string') return { ok: false };
  const trimmed = value.trim();
  if (trimmed.length === 0) return { ok: true };
  if (trimmed.length > EMOJI_MAX_LENGTH) return { ok: false };
  return { ok: true, value: trimmed };
}

/**
 * L'identifiant d'un sticker de BIBLIOTHÈQUE (#7938) — un ObjectId, rien
 * d'autre. Il n'est PAS confronté à la bibliothèque de l'expéditeur : un
 * sticker transféré ou reçu garde l'identifiant de son créateur, et le rendu
 * ne dépend jamais de lui (la pièce jointe rend).
 */
function parseStickerId(value: unknown): { ok: true; value?: string } | { ok: false } {
  if (value === undefined) return { ok: true };
  const trimmed = trimmedString(value);
  if (trimmed === null) return typeof value === 'string' ? { ok: true } : { ok: false };
  if (!STICKER_ID_PATTERN.test(trimmed)) return { ok: false };
  return { ok: true, value: trimmed.toLowerCase() };
}

/**
 * Les genres de référence qu'une ENTRÉE client fait passer sans autre preuve (#23142) : l'emoji, que sa
 * clé prouve. Une référence de pack, de bibliothèque ou de fournisseur n'entre que par
 * `stickerRefAdmission.ts`, qui la prouve et marque le descripteur admis (`markAdmittedSticker`) ; sans
 * cette marque elle n'est pas retenue, et le descripteur hérité qui la porte reste.
 */
const CLIENT_REF_KINDS: ReadonlySet<StickerRef['kind']> = new Set(['emoji']);

/**
 * Ce que la BASE garde : une référence de pack, de bibliothèque ou de fournisseur n'y entre que par
 * `stickerRefAdmission.ts` (#23142), qui l'a prouvée et réécrite. Sa relecture la rejoue sur la forme.
 */
const STORED_REF_KINDS: ReadonlySet<StickerRef['kind']> = new Set(['pack', 'user', 'emoji', 'provider']);

type RefReading = { ok: true; value?: StickerRef } | { ok: false };

/** Une référence MALFORMÉE rejette le sticker ; une référence bien formée qu'on ne sait pas encore prouver est omise. */
function parseRef(value: unknown, kinds: ReadonlySet<StickerRef['kind']>): RefReading {
  if (value === undefined || value === null) return { ok: true };
  const ref = readStickerRef(value);
  if (ref === null) return { ok: false };
  return kinds.has(ref.kind) ? { ok: true, value: ref } : { ok: true };
}

const sameEmoji = (glyph: string, ref: EmojiStickerRef): boolean => {
  const key = emojiStickerKey(glyph);
  return key !== null && stickerRefIdentity({ kind: 'emoji', key }) === stickerRefIdentity(ref);
};

/**
 * Une référence d'emoji EST tout le sticker : ni gabarit, ni textes, ni sticker
 * de bibliothèque à côté, et un emoji hérité qui désigne le MÊME emoji — sinon
 * un ancien lecteur verrait autre chose que le nouveau. L'emoji hérité ÉCRIT est
 * toujours le glyphe de la référence, jamais la variante du client (un cœur
 * texte FE0E et un cœur emoji FE0F ont la même identité, pas le même rendu) ;
 * EMOJI_MAX_LENGTH le borne comme une saisie.
 */
function legacyEmojiFor(ref: EmojiStickerRef, parts: { templateId?: string; slots?: unknown; stickerId?: string; emoji?: string }): { ok: true; value: string } | { ok: false } {
  if (parts.templateId !== undefined || parts.slots !== undefined || parts.stickerId !== undefined) return { ok: false };
  if (parts.emoji !== undefined && !sameEmoji(parts.emoji, ref)) return { ok: false };
  const glyph = emojiGlyphFromStickerKey(ref.key);
  if (glyph === null || glyph.length > EMOJI_MAX_LENGTH) return { ok: false };
  return { ok: true, value: glyph };
}

/**
 * Valide une entrée CLIENT (le champ `sticker` d'une requête de message).
 * Rend `null` — pas de sticker — dès qu'une borne est franchie ou qu'il n'y a
 * ni gabarit, ni emoji, ni sticker de bibliothèque : un sticker sans rien à rendre n'existe pas, et un
 * refus silencieux vaut mieux qu'un message rejeté pour une décoration.
 */
export function parseMessageSticker(input: unknown): MessageSticker | null {
  return readMessageSticker(input, CLIENT_REF_KINDS);
}

/**
 * Une référence de pack, de bibliothèque ou de fournisseur EST tout le sticker : seule, sans descripteur
 * hérité à côté. Le mouvement de décoration appartient à l'objet posé sur une scène, jamais à elle.
 */
function referenceOnly(ref: StickerRef, parts: { templateId?: string; slots?: unknown; stickerId?: string; emoji?: string }): MessageSticker | null {
  if (parts.templateId !== undefined || parts.slots !== undefined || parts.stickerId !== undefined) return null;
  const legacyEmoji = legacyEmojiOf(ref);
  if (parts.emoji !== undefined && parts.emoji !== legacyEmoji) return null;
  return legacyEmoji === undefined ? { ref } : { emoji: legacyEmoji, ref };
}

/**
 * Ce qu'un ANCIEN lecteur dessine d'une référence de pack ou de bibliothèque (décision #23141 § 9) :
 * son `alt`, projeté dans le descripteur hérité, borné comme une saisie. Un lecteur qui ne connaît pas
 * `ref` jette un descripteur sans gabarit, emoji ni bibliothèque, et montrerait une bulle vide. Un média
 * de fournisseur n'a pas d'emoji : son titre voyage dans le texte du message.
 */
export function legacyEmojiOf(ref: StickerRef): string | undefined {
  if (ref.kind !== 'pack' && ref.kind !== 'user') return undefined;
  const alt = ref.alt.trim();
  return alt.length > 0 && alt.length <= EMOJI_MAX_LENGTH ? alt : undefined;
}

/** Le genre de la référence bien formée que porte le champ `sticker`, ou `null`. */
export function stickerReferenceKind(input: unknown): StickerRef['kind'] | null {
  if (!isPlainObject(input) || input['ref'] === undefined || input['ref'] === null) return null;
  return readStickerRef(input['ref'])?.kind ?? null;
}

function readMessageSticker(input: unknown, refKinds: ReadonlySet<StickerRef['kind']>): MessageSticker | null {
  if (!isPlainObject(input)) return null;

  const templateId = parseTemplateId(input['templateId']);
  const slots = parseSlots(input['slots']);
  const animation = parseAnimation(input['animation']);
  const emoji = parseEmoji(input['emoji']);
  const stickerId = parseStickerId(input['stickerId']);
  const ref = parseRef(input['ref'], refKinds);
  if (!templateId.ok || !slots.ok || !animation.ok || !emoji.ok || !stickerId.ok || !ref.ok) return null;
  if (ref.value !== undefined && ref.value.kind !== 'emoji') {
    return referenceOnly(ref.value, { templateId: templateId.value, slots: slots.value, stickerId: stickerId.value, emoji: emoji.value });
  }

  const legacyEmoji = ref.value?.kind === 'emoji'
    ? legacyEmojiFor(ref.value, { templateId: templateId.value, slots: slots.value, stickerId: stickerId.value, emoji: emoji.value })
    : { ok: true as const, value: emoji.value };
  if (!legacyEmoji.ok) return null;
  if (templateId.value === undefined && legacyEmoji.value === undefined && stickerId.value === undefined) return null;

  return {
    ...(templateId.value !== undefined ? { templateId: templateId.value } : {}),
    ...(slots.value !== undefined ? { slots: slots.value } : {}),
    ...(animation.value !== undefined ? { animation: animation.value } : {}),
    ...(legacyEmoji.value !== undefined ? { emoji: legacyEmoji.value } : {}),
    ...(stickerId.value !== undefined ? { stickerId: stickerId.value } : {}),
    ...(ref.value !== undefined ? { ref: ref.value } : {}),
  };
}

/**
 * Relit `metadata.sticker` tel que le serveur l'a écrit (Prisma `Json?`, forme
 * inconnue au type). Repasse par `parseMessageSticker` : ce qui sort de la base
 * n'est pas plus digne de confiance que ce qui y entre, une ligne antérieure au
 * durcissement d'une borne ne doit pas la contourner à la relecture.
 */
export function stickerFromMetadata(metadata: unknown): MessageSticker | null {
  if (!isPlainObject(metadata)) return null;
  if (!('sticker' in metadata)) return null;
  return readMessageSticker(metadata['sticker'], STORED_REF_KINDS);
}

/**
 * Les descripteurs que `stickerRefAdmission.ts` a ADMIS (#23142). Une table d'identité, jamais un champ :
 * une charge JSON ne peut pas fabriquer un objet qu'elle contient, donc aucun client ne fait passer une
 * référence non prouvée pour admise.
 */
const ADMITTED = new WeakSet<MessageSticker>();

/** Marque un descripteur admis, et le rend. Seule l'admission l'appelle. */
export function markAdmittedSticker(sticker: MessageSticker): MessageSticker {
  ADMITTED.add(sticker);
  return sticker;
}

/** Ce qui s'écrit sous `metadata.sticker` : le descripteur ADMIS tel quel, sinon la loi d'une entrée client. */
export function writableMessageSticker(input: unknown): MessageSticker | null {
  if (isPlainObject(input) && ADMITTED.has(input as MessageSticker)) return input as MessageSticker;
  return parseMessageSticker(input);
}

/** Le champ `sticker` porte-t-il une référence BIEN FORMÉE, de tout genre ? Elle reste à admettre. */
export function carriesStickerReference(input: unknown): boolean {
  return stickerReferenceKind(input) !== null;
}

/**
 * Hisse `metadata.sticker` en champ racine `sticker` sur UNE entité. Miroir de
 * `hoistLocationOnto` — source unique pour tous les payloads REST/socket, afin
 * qu'une surface de lecture n'oublie pas le hoist qu'une autre applique.
 * Sans sticker, rend l'entité TELLE QUELLE : aucune clé `sticker: undefined`
 * ne vient élargir le jeu de clés servi.
 *
 * Contrainte `object` plutôt que `{ metadata?: unknown }` : un type dont tous
 * les membres sont optionnels est « faible » pour le compilateur, qui refuse
 * alors toute ligne SANS `metadata` — or un `select` qui ne charge pas la
 * colonne produit exactement une telle ligne, et elle doit rester hissable
 * (no-op) sans cast au site d'appel.
 */
export function hoistStickerOnto<T extends object>(entity: T): T & { sticker?: MessageSticker } {
  const sticker = stickerFromMetadata((entity as { metadata?: unknown }).metadata);
  if (!sticker) return entity;
  return { ...entity, sticker };
}

/**
 * Une RÉFÉRENCE est tout le sticker (#23142) : posée à côté d'une pièce jointe,
 * d'une copie ou d'un transfert, l'ancien lecteur dessinerait la pièce et le
 * nouveau la référence — deux contenus pour un message. Le descripteur hérité
 * garde, lui, sa pièce rendue.
 */
export function stickerReferenceTravelsWithPieces(params: {
  readonly sticker: unknown;
  readonly hasAttachments: boolean;
  readonly forwardedFromId?: string | null;
  readonly copyAttachmentsFromMessageId?: string | null;
}): boolean {
  if (params.hasAttachments) return carriesStickerReference(params.sticker);
  // Un transfert ou une diffusion ne porte pas de référence de pack, de bibliothèque ou de fournisseur :
  // elle y est IGNORÉE (`admitSendSticker`) et le descripteur hérité seul part, comme avant #23142. Seule
  // la référence d'emoji, que la loi du client retient, y est refusée.
  const copies = Boolean(params.forwardedFromId) || Boolean(params.copyAttachmentsFromMessageId);
  return copies && parseMessageSticker(params.sticker)?.ref !== undefined;
}
