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
 *
 * Les actifs des VERSIONS PUBLIÉES (#23143) vivent à part, dans le magasin
 * adressé du volume (`sticker-pack-assets/<sha16>.webp|lottie`) : l'approbation
 * d'une proposition y garde chaque actif que le portail a admis, UNE fois pour
 * toutes. Une adresse ne garde qu'un actif : d'autres octets sous la même
 * adresse sont une collision, refusée, jamais une réécriture. Rien n'en est
 * jamais retiré — une version citée reste lisible —, et rien n'y entre que le
 * portail n'ait admis, à l'approbation d'un pack par un modérateur : tout ce
 * qu'il garde se sert, relu contre son adresse. Y compris l'actif d'une
 * approbation qui a échoué plus loin (un fichier refusé, une collision) :
 * aucune version ne le cite, et seul qui connaît son empreinte peut le
 * demander.
 */
import { createHash, randomUUID } from 'node:crypto';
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

/** Un actif admis, sous son adresse `<sha16>.webp|lottie` et avec l'empreinte entière de ses octets. */
export type KeptStickerAsset = { readonly file: string; readonly bytes: Buffer; readonly sha256: string };

/**
 * Le magasin adressé des actifs PUBLIÉS (#23143) : un actif par adresse, écrit une fois pour toutes.
 * `keep` rend `collision` quand l'adresse garde déjà un AUTRE actif, `kept` quand elle garde celui-ci.
 */
export interface StickerPackAssetStore {
  keep(asset: KeptStickerAsset): Promise<'kept' | 'collision'>;
  /** L'adresse garde-t-elle un actif ? Sans lire ses octets. */
  has(file: string): Promise<boolean>;
  /** Les octets gardés sous l'adresse, `null` s'il n'y en a pas. */
  read(file: string): Promise<Buffer | null>;
}

export type StickerPackAssetsDeps = {
  readonly prisma: Pick<PrismaClient, 'stickerPack' | 'stickerPackItem'>;
  readonly files: StickerPackFileReader;
  /** Le magasin des actifs publiés ; celui du volume des téléversements par défaut. */
  readonly store?: StickerPackAssetStore;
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

const uploadsRoot = (): string => process.env.UPLOAD_PATH || '/app/uploads';

export const defaultStickerPackFileReader = (): StickerPackFileReader => diskStickerPackFileReader(uploadsRoot());

/** Le dossier du volume qui garde les actifs publiés, un fichier par adresse. */
export const STICKER_PACK_ASSET_FOLDER = 'sticker-pack-assets';

/** Une adresse d'actif publié : seize hexadécimaux minuscules, puis l'un des deux formats d'un pack. */
const PUBLISHED_ASSET_FILE = /^[0-9a-f]{16}\.(?:webp|lottie)$/;

const isAlreadyThere = (error: unknown): boolean => (error as NodeJS.ErrnoException | null)?.code === 'EEXIST';

/**
 * Le magasin des actifs publiés, sur le volume. Une écriture passe par un fichier temporaire puis un lien
 * vers l'adresse, qui échoue si l'adresse existe : un actif à son adresse est entier, ou absent, et deux
 * publications simultanées du même actif n'en écrivent qu'un.
 */
export function diskStickerPackAssetStore(basePath: string): StickerPackAssetStore {
  const root = path.resolve(basePath, STICKER_PACK_ASSET_FOLDER);
  const at = (file: string): string | null => (PUBLISHED_ASSET_FILE.test(file) ? path.join(root, file) : null);
  const read = async (file: string): Promise<Buffer | null> => {
    const target = at(file);
    if (target === null) return null;
    try {
      return await fs.readFile(target);
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  };
  return {
    keep: async ({ file, bytes, sha256 }) => {
      const target = at(file);
      if (target === null || sha256Hex(bytes) !== sha256 || !file.startsWith(sha256.slice(0, 16))) {
        throw new Error(`Not the address of these bytes: ${file}`);
      }
      const existing = await read(file);
      if (existing !== null) return sha256Hex(existing) === sha256 ? 'kept' : 'collision';
      await fs.mkdir(root, { recursive: true });
      const temporary = path.join(root, `.${file}.${randomUUID()}.tmp`);
      await fs.writeFile(temporary, bytes, { flag: 'wx' });
      try {
        await fs.link(temporary, target);
        return 'kept';
      } catch (error) {
        if (!isAlreadyThere(error)) throw error;
        const raced = await read(file);
        return raced !== null && sha256Hex(raced) === sha256 ? 'kept' : 'collision';
      } finally {
        await fs.unlink(temporary).catch(() => undefined);
      }
    },
    has: async (file) => {
      const target = at(file);
      if (target === null) return false;
      try {
        return (await fs.stat(target)).isFile();
      } catch (error) {
        if (isMissing(error)) return false;
        throw error;
      }
    },
    read,
  };
}

export const defaultStickerPackAssetStore = (): StickerPackAssetStore => diskStickerPackAssetStore(uploadsRoot());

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
  private readonly store: StickerPackAssetStore;

  constructor(deps: StickerPackAssetsDeps) {
    this.prisma = deps.prisma;
    this.files = deps.files;
    this.store = deps.store ?? defaultStickerPackAssetStore();
  }

  /**
   * Une adresse `<sha16>.png|webp|gif|lottie` appartient-elle à un pack PUBLIÉ, ou à une version publiée ? Deux lectures
   * de base, puis au plus un regard sur le magasin des versions, aucune lecture d'octets ni hachage : c'est la réponse
   * d'une revalidation (304), dont le client détient déjà les octets de l'empreinte.
   */
  async isApproved(src: string): Promise<boolean> {
    const address = addressOf(src);
    if (address === null) return false;
    return (await this.publishedCandidates(address)).length > 0 || (await this.store.has(src));
  }

  /**
   * Les octets d'une adresse `<sha16>.png|webp|gif|lottie`, d'un pack PUBLIÉ ou d'une version publiée, et intacts — `null`
   * sinon. Un actif de version se relit contre son adresse : des octets altérés sur le volume ne se servent jamais.
   */
  async approvedFile(src: string): Promise<StickerPackFile | null> {
    const address = addressOf(src);
    if (address === null) return null;
    for (const candidate of await this.publishedCandidates(address)) {
      const bytes = await this.files.read(candidate.path);
      if (bytes !== null && sha256Hex(bytes) === candidate.sha256) return { bytes, contentType: address.contentType };
    }
    const kept = await this.store.read(src);
    return kept !== null && sha256Hex(kept).startsWith(address.prefix) ? { bytes: kept, contentType: address.contentType } : null;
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
