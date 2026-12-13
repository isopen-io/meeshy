/**
 * LIRE un sticker de bibliothèque par sa référence (#23143, #23150, décision #23141 § 5) : la porte que
 * `GET /stickers/:id` et `GET /stickers/file/:token` partagent.
 *
 *  - `grant` remet à un lecteur AUTORISÉ une adresse signée, courte, liée à lui (`stickerFileSignature.ts`),
 *    avec ce qu'il faut pour réserver la place du sticker (type, dimensions, animé). Il ne rend ni le nom,
 *    ni la description, ni la source, ni le propriétaire : le texte de remplacement voyage avec la référence
 *    du message, pas avec l'actif ;
 *  - `open` sert les octets d'une adresse signée en REJOUANT la loi pour le lecteur qu'elle nomme : une
 *    adresse remise avant un départ, un bannissement, un rappel ou un retrait de modération ne sert plus rien.
 *
 * Tout refus a la même forme, `not-found` : un non-autorisé ne distingue pas un sticker qui existe d'un
 * identifiant inventé. Seule l'absence de clé de signature se dit (`signing-unavailable`, 503) : elle ne
 * dépend pas du sticker, et c'est une panne d'exploitation à voir, pas un refus.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isStickerPublicId } from '@meeshy/shared/types/sticker-definition';
import type { SigningKeys } from '../attachments/readerFileSignature';
import { checkStickerFileToken, signStickerFileUrl, type StickerReader } from './stickerFileSignature';
import type { ReadableStickerRow } from './userStickerReadAccess';

export type StickerReadLaw = (input: {
  readonly sticker: ReadableStickerRow;
  readonly reader: StickerReader;
  readonly ownerStillKeepsIt: boolean;
  readonly now: Date;
}) => Promise<boolean>;

export type StickerFileReader = (relativePath: string) => Promise<Buffer | null>;

export type UserStickerReaderDeps = {
  readonly prisma: Pick<PrismaClient, 'userSticker'>;
  readonly law: StickerReadLaw;
  readonly keys: () => SigningKeys;
  readonly readFile: StickerFileReader;
};

export type StickerGrant =
  | {
      readonly kind: 'granted';
      readonly id: string;
      readonly url: string;
      readonly expiresAt: Date;
      readonly mimeType: string;
      readonly width: number;
      readonly height: number;
      readonly animated: boolean;
    }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'signing-unavailable' };

export type StickerOpening =
  | { readonly kind: 'serve'; readonly bytes: Buffer; readonly mimeType: string; readonly maxAgeSeconds: number }
  | { readonly kind: 'not-found' };

const ROW_SELECT = {
  id: true,
  userId: true,
  mimeType: true,
  filePath: true,
  width: true,
  height: true,
  animated: true,
  deletedAt: true,
  moderationHiddenAt: true,
} as const;

type StickerFileRow = {
  readonly id: string;
  readonly userId: string;
  readonly mimeType: string;
  readonly filePath: string;
  readonly width: number;
  readonly height: number;
  readonly animated: boolean;
  readonly deletedAt?: Date | null;
  readonly moderationHiddenAt?: Date | null;
};

const NOT_FOUND = { kind: 'not-found' } as const;

export class UserStickerReader {
  constructor(private readonly deps: UserStickerReaderDeps) {}

  async grant(publicId: string, reader: StickerReader, now: Date): Promise<StickerGrant> {
    const row = await this.authorized(publicId, reader, now);
    if (row === null) return NOT_FOUND;
    const signed = signStickerFileUrl({ grant: { publicId, reader }, keys: this.deps.keys(), now });
    if (signed === null) return { kind: 'signing-unavailable' };
    return {
      kind: 'granted',
      id: publicId,
      url: signed.url,
      expiresAt: signed.expiresAt,
      mimeType: row.mimeType,
      width: row.width,
      height: row.height,
      animated: row.animated,
    };
  }

  async open(token: string, now: Date): Promise<StickerOpening> {
    const check = checkStickerFileToken({ token, keys: this.deps.keys(), now });
    if (check.kind !== 'valid') return NOT_FOUND;
    const row = await this.authorized(check.publicId, check.reader, now);
    if (row === null) return NOT_FOUND;
    const bytes = await this.deps.readFile(row.filePath);
    if (bytes === null) return NOT_FOUND;
    return { kind: 'serve', bytes, mimeType: row.mimeType, maxAgeSeconds: check.remainingSeconds };
  }

  private async authorized(publicId: string, reader: StickerReader, now: Date): Promise<StickerFileRow | null> {
    if (!isStickerPublicId(publicId)) return null;
    const row: StickerFileRow | null = await this.deps.prisma.userSticker.findFirst({ where: { publicId }, select: ROW_SELECT });
    if (row === null) return null;
    const ownerStillKeepsIt = row.deletedAt === null || row.deletedAt === undefined;
    const allowed = await this.deps.law({ sticker: row, reader, ownerStillKeepsIt, now });
    return allowed ? row : null;
  }
}
