/**
 * LES FICHIERS DES PACKS DE STICKERS DE TIERS, SERVIS PAR LEUR CONTENU (#10188).
 *
 * Les packs officiels vivent dans l'image (`assets/packs/`, liste blanche
 * calculée au démarrage, `PackIndex`). Ceux des tiers vivent dans le volume des
 * téléversements, un dossier par proposition (`sticker-packs/<id>/<clé>.<ext>`),
 * parce que ce volume les POSSÈDE pack par pack : un refus remplacé, une purge
 * de compte (LP3) retirent les fichiers d'UNE proposition sans toucher ceux
 * d'une autre. Les dédupliquer sur le disque ferait supprimer, avec un pack,
 * les octets identiques d'un autre.
 *
 * L'adressage par contenu est donc LOGIQUE : la proposition grave l'empreinte
 * des octets gardés (`StickerPackItem.sha256`) et ce module résout une adresse
 * `<sha16>.<ext>` vers ces octets — d'un pack PUBLIÉ seulement (la porte est
 * publique, elle ne précède jamais la modération), de l'extension que le type
 * gardé produit, et dont le contenu relu porte TOUJOURS l'empreinte annoncée :
 * un fichier altéré sur le volume ne se sert jamais sous une adresse
 * immuable qui n'est plus la sienne.
 *
 * Une même image peut servir deux packs : elle se sert dès que l'UN est publié
 * (mêmes octets, même empreinte), comme les fichiers des lens (`LensPacks`).
 *
 * Le FILM d'un sticker animé (#22860) passe par la même porte, sous sa propre
 * adresse `<sha16>.lottie` et ses propres colonnes (`filmSha256`, `filmPath`) :
 * une image ne se sert jamais sous l'adresse d'un film, ni l'inverse.
 */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { stickerPackAssetContentType, stickerPackFilmContentType } from '@meeshy/shared/types/sticker-pack-asset';
import { prefixRange } from '../../utils/prefix-range';

export interface StickerPackFileReader {
  /** Les octets d'un fichier du volume, `null` s'il n'y est pas (ou s'il sortirait de sa racine). */
  read(relativePath: string): Promise<Buffer | null>;
}

export type StickerPackFile = { readonly bytes: Buffer; readonly contentType: string };

export type StickerPackAssetsDeps = {
  readonly prisma: Pick<PrismaClient, 'stickerPack' | 'stickerPackItem'>;
  readonly files: StickerPackFileReader;
};

export const sha256Hex = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

const isMissing = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === 'ENOENT' || code === 'EISDIR' || code === 'ENOTDIR';
};

/** Le volume réel, confiné à sa racine : un chemin qui en sortirait rend `null`, jamais un fichier. */
export function diskStickerPackFileReader(basePath: string): StickerPackFileReader {
  const root = path.resolve(basePath);
  return {
    read: async (relativePath) => {
      const absolute = path.resolve(root, relativePath);
      if (!absolute.startsWith(`${root}${path.sep}`)) return null;
      try {
        return await fs.readFile(absolute);
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },
  };
}

export const defaultStickerPackFileReader = (): StickerPackFileReader => diskStickerPackFileReader(process.env.UPLOAD_PATH || '/app/uploads');

type Candidate = { readonly packId: string; readonly path: string; readonly sha256: string };

/** Ce qu'une adresse désigne : une image d'un type gardé, ou le film d'un sticker. */
type Address = { readonly kind: 'image' | 'film'; readonly contentType: string; readonly prefix: string };

const addressOf = (src: string): Address | null => {
  const image = stickerPackAssetContentType(src);
  if (image !== null) return { kind: 'image', contentType: image, prefix: src.slice(0, 16) };
  const film = stickerPackFilmContentType(src);
  return film === null ? null : { kind: 'film', contentType: film, prefix: src.slice(0, 16) };
};

export class StickerPackAssets {
  private readonly prisma: StickerPackAssetsDeps['prisma'];
  private readonly files: StickerPackFileReader;

  constructor(deps: StickerPackAssetsDeps) {
    this.prisma = deps.prisma;
    this.files = deps.files;
  }

  /**
   * Une adresse `<sha16>.png|webp|gif|lottie` appartient-elle à un pack PUBLIÉ ? Deux lectures de base, aucune lecture du
   * volume ni hachage : c'est la réponse d'une revalidation (304), dont le client détient déjà les octets de l'empreinte.
   */
  async isApproved(src: string): Promise<boolean> {
    const address = addressOf(src);
    return address !== null && (await this.publishedCandidates(address)).length > 0;
  }

  /** Les octets d'une adresse `<sha16>.png|webp|gif|lottie`, d'un pack PUBLIÉ et intacts — `null` sinon. */
  async approvedFile(src: string): Promise<StickerPackFile | null> {
    const address = addressOf(src);
    if (address === null) return null;
    for (const candidate of await this.publishedCandidates(address)) {
      const bytes = await this.files.read(candidate.path);
      if (bytes !== null && sha256Hex(bytes) === candidate.sha256) return { bytes, contentType: address.contentType };
    }
    return null;
  }

  private async publishedCandidates(address: Address): Promise<readonly Candidate[]> {
    const candidates = address.kind === 'film' ? await this.films(address.prefix) : await this.images(address);
    if (candidates.length === 0) return [];
    const published = await this.prisma.stickerPack.findMany({
      where: { id: { in: [...new Set(candidates.map((row) => row.packId))] }, status: 'approved' },
      select: { id: true },
    });
    const publishedIds = new Set(published.map((pack) => pack.id));
    return candidates.filter((row) => publishedIds.has(row.packId));
  }

  private async images(address: Address): Promise<readonly Candidate[]> {
    const rows = await this.prisma.stickerPackItem.findMany({
      where: { sha256: prefixRange(address.prefix) },
      select: { packId: true, filePath: true, sha256: true, mimeType: true },
    });
    return rows.flatMap((row) => (row.mimeType === address.contentType && row.sha256 !== null ? [{ packId: row.packId, path: row.filePath, sha256: row.sha256 }] : []));
  }

  private async films(prefix: string): Promise<readonly Candidate[]> {
    const rows = await this.prisma.stickerPackItem.findMany({
      where: { filmSha256: prefixRange(prefix) },
      select: { packId: true, filmPath: true, filmSha256: true },
    });
    return rows.flatMap((row) => (row.filmPath !== null && row.filmSha256 !== null ? [{ packId: row.packId, path: row.filmPath, sha256: row.filmSha256 }] : []));
  }
}
