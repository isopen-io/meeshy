/**
 * L'ADMISSION D'UNE RÉFÉRENCE DE STICKER à l'envoi (#23142, #23146, décision #23141 §§ 4, 6, 9).
 *
 * Un message de type `sticker` porte UNE référence et aucune pièce jointe. La passerelle n'admet que ce
 * qu'elle sait PROUVER, et réécrit la référence champ par champ : rien de ce que le client a posé à côté
 * n'atteint la base.
 *
 * - **pack** : la version `(pack, rev)` existe et sert l'item `key` ; `alt` est RÉÉCRIT depuis le
 *   manifeste ; `lang` désigne une variante de l'item ; les textes des zones logent ENTIERS dans leur
 *   zone (`stickerRefFitsItem`). Un pack payant est refusé : la possession d'un pack de stickers ne se
 *   lit pas encore, et aucun pack Meeshy n'a de prix (fail-closed, comme `installedStickerPackRevisions`).
 * - **user** : le sticker existe et n'est pas retiré par la modération ; l'expéditeur en est le
 *   PROPRIÉTAIRE (et il est encore dans sa bibliothèque), ou la loi de lecture l'admet déjà (il l'a reçu
 *   dans une conversation dont il est membre : un transfert). Sinon un ex-membre qui a gardé le
 *   `publicId` se rendrait l'accès en le citant ailleurs (exigence de l'audit G3b sur #23142). Le
 *   sticker est MARQUÉ cité avant que le message n'existe : un retrait de la bibliothèque ne peut plus
 *   l'emporter pendant l'écriture. La citation elle-même se range après l'écriture, avec l'identifiant
 *   du message lu en base (`recordMessageStickerCitation`).
 * - **emoji** : sa clé suffit, et `parseMessageSticker` l'admet déjà avec le descripteur hérité ; elle ne
 *   passe pas ici.
 * - **provider** : `klipy` seul, slug, titre et dimensions bornés, aucune URL (`readStickerRef`) ; son titre
 *   devient le texte du message.
 *
 * L'ancien lecteur (décision § 9) lit le descripteur hérité : la référence admise d'un pack ou d'une
 * bibliothèque y projette son `alt` en `emoji` (`legacyEmojiOf`).
 *
 * Un refus ne dit jamais POURQUOI un sticker de bibliothèque n'est pas admis : inconnu, retiré, ou d'un
 * autre compte rendent le même code, sans quoi la route deviendrait un oracle d'existence.
 *
 * Le texte du message (`content`) est composé ici, par `stickerMessageText`, dans la langue de
 * l'expéditeur : ce que montrent les zones, sinon la description d'un Genmoji, sinon le titre de l'item.
 *
 * @see packages/shared/decisions/2026-12-10-un-sticker-est-une-reference-a-un-item-de-pack-en-deux-formats-23141.md
 */
import type { MessageSticker } from '@meeshy/shared/types/message-sticker';
import { legacyEmojiOf } from './messageSticker';
import {
  isFilledStickerText,
  readStickerRef,
  STICKER_REF_LIMITS,
  stickerMessageText,
  stickerRefFitsItem,
  type PackStickerRef,
  type ProviderMediaRef,
  type StickerMessageText,
  type StickerRef,
  type UserStickerRef,
} from '@meeshy/shared/types/sticker-ref';
import type { StickerPackItem } from '@meeshy/shared/types/sticker-pack-revision';
import type { StickerReader } from './stickerFileSignature';
import type { StickerPackRevisions } from './StickerPackRevisions';

/** Les raisons d'un refus, stables : elles voyagent en `code`. */
export const STICKER_REF_REFUSALS = {
  /** La référence est malformée, ou posée à côté d'un descripteur hérité (gabarit, textes, emoji, bibliothèque). */
  malformed: 'STICKER_REF_MALFORMED',
  /** La version, l'item, la variante ou les textes ne se lisent pas dans le manifeste ; ou le pack est payant. */
  unknownPackItem: 'STICKER_PACK_ITEM_UNKNOWN',
  /** Sticker de bibliothèque inconnu, retiré, ou que l'expéditeur n'a pas le droit de citer : un seul code. */
  unavailableUserSticker: 'STICKER_USER_UNAVAILABLE',
} as const;

export type StickerRefRefusalCode = (typeof STICKER_REF_REFUSALS)[keyof typeof STICKER_REF_REFUSALS];

/** Ce que l'admission lit d'un sticker de bibliothèque. */
export type CitableUserSticker = {
  /** L'identifiant de LIGNE, jamais servi. */
  readonly id: string;
  readonly userId: string;
  readonly description: string | null;
  readonly deletedAt: Date | null;
  readonly moderationHiddenAt: Date | null;
};

export type StickerRefAdmissionDeps = {
  readonly revisions: Pick<StickerPackRevisions, 'revision'>;
  /** La ligne d'un sticker de bibliothèque par son identifiant OPAQUE, ou `null`. */
  readonly findUserSticker: (publicId: string) => Promise<CitableUserSticker | null>;
  /** La loi de lecture (`mayReadUserSticker`) : ce lecteur voit-il déjà ce sticker par une citation ? */
  readonly mayReadCited: (sticker: CitableUserSticker, reader: StickerReader, now: Date) => Promise<boolean>;
  /** Pose `lastCitedAt` sur la ligne (`markStickerCited`) ; `false` si la ligne a disparu entre-temps. */
  readonly markCited: (rowId: string, at: Date) => Promise<boolean>;
  readonly now?: () => Date;
};

export type StickerRefAdmissionInput = {
  /** Le champ `sticker` de la requête, tel que le client l'a envoyé. */
  readonly sticker: unknown;
  /** Qui envoie : un compte ou un participant sans compte. */
  readonly sender: StickerReader;
  /** La langue de l'expéditeur, celle où le texte du message se compose. */
  readonly senderLang: string;
};

/** L'identifiant OPAQUE d'un sticker de bibliothèque que le message cite, à ranger après l'écriture. */
export type StickerCitationToRecord = { readonly stickerId: string };

export type StickerRefAdmission =
  /** Aucune référence à prouver ici : pas de sticker, un descripteur hérité, ou une référence d'emoji. */
  | { readonly kind: 'not-a-reference' }
  | {
      readonly kind: 'admitted';
      /** Le descripteur à écrire : la référence ADMISE, seule. */
      readonly sticker: MessageSticker;
      /** Le texte du message, ou `null` (emoji de fournisseur, aucun texte). */
      readonly text: StickerMessageText | null;
      readonly citation: StickerCitationToRecord | null;
    }
  | { readonly kind: 'refused'; readonly code: StickerRefRefusalCode };

const LEGACY_FIELDS = ['templateId', 'slots', 'emoji', 'stickerId'] as const;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const refused = (code: StickerRefRefusalCode): StickerRefAdmission => ({ kind: 'refused', code });

/** Le descripteur ADMIS : la référence, et pour l'ancien lecteur son `alt` en emoji hérité (§ 9). */
const admitted = (ref: StickerRef, text: StickerMessageText | null, citation: StickerCitationToRecord | null): StickerRefAdmission => {
  const emoji = legacyEmojiOf(ref);
  return { kind: 'admitted', sticker: emoji === undefined ? { ref } : { emoji, ref }, text, citation };
};

const isPaid = (price: number | undefined): boolean => price !== undefined && price > 0;

/** La référence de pack, réécrite champ par champ : `alt` vient du manifeste, jamais du client. */
const admittedPackRef = (ref: PackStickerRef, item: StickerPackItem): PackStickerRef => ({
  kind: 'pack',
  pack: ref.pack,
  rev: ref.rev,
  key: ref.key,
  alt: item.alt,
  ...(ref.lang !== undefined ? { lang: ref.lang } : {}),
  ...(ref.slots !== undefined ? { slots: { ...ref.slots } } : {}),
});

const servesVariant = (item: StickerPackItem, lang: string | undefined): boolean =>
  lang === undefined || item.variants.some((variant) => variant.lang === lang);

async function admitPackRef(deps: StickerRefAdmissionDeps, ref: PackStickerRef, senderLang: string): Promise<StickerRefAdmission> {
  const file = await deps.revisions.revision(ref.pack, ref.rev);
  if (file === null || isPaid(file.manifest.price)) return refused(STICKER_REF_REFUSALS.unknownPackItem);
  const item = file.manifest.items.find((candidate) => candidate.key === ref.key);
  if (item === undefined || !servesVariant(item, ref.lang) || !stickerRefFitsItem(ref, item)) {
    return refused(STICKER_REF_REFUSALS.unknownPackItem);
  }
  const packRef = admittedPackRef(ref, item);
  return admitted(packRef, stickerMessageText({ ref: packRef, item, senderLang }), null);
}

const ownsKeptSticker = (sticker: CitableUserSticker, sender: StickerReader): boolean =>
  sender.kind === 'user' && sender.userId === sticker.userId && sticker.deletedAt === null;

async function admitUserRef(deps: StickerRefAdmissionDeps, ref: UserStickerRef, input: StickerRefAdmissionInput): Promise<StickerRefAdmission> {
  const now = (deps.now ?? (() => new Date()))();
  const sticker = await deps.findUserSticker(ref.id);
  if (sticker === null || sticker.moderationHiddenAt !== null) return refused(STICKER_REF_REFUSALS.unavailableUserSticker);
  const mayCite = ownsKeptSticker(sticker, input.sender) || (await deps.mayReadCited(sticker, input.sender, now));
  if (!mayCite || !(await deps.markCited(sticker.id, now))) return refused(STICKER_REF_REFUSALS.unavailableUserSticker);
  // L'alt d'un sticker de bibliothèque se lit sur sa LIGNE quand elle en porte un (la description d'un
  // Genmoji, décision § 5) ; sinon celui du client, que `readStickerRef` a déjà borné.
  const alt = sticker.description !== null && isFilledStickerText(sticker.description, STICKER_REF_LIMITS.maxAltLength) ? sticker.description : ref.alt;
  const userRef: UserStickerRef = { kind: 'user', id: ref.id, alt };
  return admitted(userRef, stickerMessageText({ ref: userRef, description: sticker.description, senderLang: input.senderLang }), { stickerId: ref.id });
}

/** Le titre d'un média de fournisseur voyage dans le texte : c'est ce qu'un ancien lecteur montre, jamais une bulle vide. */
const admitProviderRef = (ref: ProviderMediaRef): StickerRefAdmission =>
  admitted(
    { kind: 'provider', provider: ref.provider, media: ref.media, slug: ref.slug, title: ref.title, width: ref.width, height: ref.height },
    { text: ref.title, lang: null },
    null,
  );

/**
 * Admet la référence que porte le champ `sticker` d'un envoi. Un sticker sans référence, ou dont la
 * référence est un emoji, n'est pas l'affaire de cette porte (`not-a-reference`) : `parseMessageSticker`
 * en reste la loi.
 */
export async function admitStickerRef(deps: StickerRefAdmissionDeps, input: StickerRefAdmissionInput): Promise<StickerRefAdmission> {
  if (!isPlainObject(input.sticker) || input.sticker['ref'] === undefined || input.sticker['ref'] === null) {
    return { kind: 'not-a-reference' };
  }
  const ref = readStickerRef(input.sticker['ref']);
  if (ref === null) return refused(STICKER_REF_REFUSALS.malformed);
  if (ref.kind === 'emoji') return { kind: 'not-a-reference' };
  const descriptor = input.sticker;
  if (LEGACY_FIELDS.some((field) => descriptor[field] !== undefined)) return refused(STICKER_REF_REFUSALS.malformed);

  switch (ref.kind) {
    case 'pack':
      return admitPackRef(deps, ref, input.senderLang);
    case 'user':
      return admitUserRef(deps, ref, input);
    case 'provider':
      return admitProviderRef(ref);
  }
}
