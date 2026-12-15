/**
 * LA TABLE D'ALIAS DES STICKERS, telle que la passerelle la lit et la sert (#23999, #24015).
 *
 * Le découpage thématique (`tools/stickers-generateurs/packs-thematiques/decoupage.ts`) a renommé les packs et
 * les clés du catalogue ; `packages/shared/design/sticker-packs/aliases.json` dit où chaque ancien id est
 * passé. La passerelle la lit UNE fois, au premier besoin, à côté du registre (`packDesignDirCandidates`), et :
 * - la SERT dans l'enveloppe commune, sous l'empreinte des octets du fichier (`GET /api/v1/sticker-packs/aliases`) :
 *   les trois clients résolvent par elle un favori, un récent ou un gabarit d'hier ;
 * - la LIT pour les choix d'installation gardés sous un ancien slug (`stickerPackSpec`, sans migration des lignes
 *   `UserStickerPack`) et pour les gabarits `pack.<ancien slug>.<clé>` (`legacyStickerIdentity`).
 *
 * Une table absente ou illisible se lit VIDE : rien ne se traduit, rien ne se suppose, et le démarrage ne
 * tombe pas pour autant — un ancien id rend alors ce qu'il rendait avant le découpage.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  isAliasedStickerPack,
  parseStickerPackAliases,
  stickerPackSuccessors,
  type StickerPackAliases,
} from '@meeshy/shared/types/sticker-pack-aliases';
import { packDesignDirCandidates } from '../packs/PackIndex';

export const STICKER_PACK_ALIASES_FILE = 'sticker-packs/aliases.json';

export type ServedStickerPackAliases = {
  readonly table: StickerPackAliases;
  /** Les octets du fichier, dont l'empreinte est l'ETag de la route ; ceux de la table vide s'il ne se lit pas. */
  readonly bytes: Buffer;
  /** L'empreinte SHA-256 de ces octets : l'ETag fort de la route. */
  readonly sha256: string;
};

const EMPTY_TABLE: StickerPackAliases = { version: 1, publisher: 'meeshy', packs: {}, items: {} };

const served = (table: StickerPackAliases, bytes: Buffer): ServedStickerPackAliases => ({
  table,
  bytes,
  sha256: createHash('sha256').update(bytes).digest('hex'),
});

export const EMPTY_STICKER_PACK_ALIASES: ServedStickerPackAliases = served(EMPTY_TABLE, Buffer.from(`${JSON.stringify(EMPTY_TABLE)}\n`));

/** Lit les octets d'une table ; la table vide s'ils manquent ou n'ont pas sa forme. */
export function readStickerPackAliases(bytes: Buffer | null): ServedStickerPackAliases {
  if (bytes === null) return EMPTY_STICKER_PACK_ALIASES;
  try {
    const table = parseStickerPackAliases(JSON.parse(bytes.toString('utf8')) as unknown);
    return table === null ? EMPTY_STICKER_PACK_ALIASES : served(table, bytes);
  } catch {
    return EMPTY_STICKER_PACK_ALIASES;
  }
}

/** La table du premier dossier de design qui existe. */
export function loadStickerPackAliases(candidates: readonly string[] = packDesignDirCandidates()): ServedStickerPackAliases {
  const dir = candidates.find((candidate) => existsSync(candidate));
  const path = dir === undefined ? null : join(dir, STICKER_PACK_ALIASES_FILE);
  return readStickerPackAliases(path !== null && existsSync(path) ? readFileSync(path) : null);
}

let startup: ServedStickerPackAliases | undefined;

/** La table du DÉPÔT, lue une seule fois par processus. */
export function startupStickerPackAliases(): ServedStickerPackAliases {
  startup ??= loadStickerPackAliases();
  return startup;
}

/** Les successeurs d'un ancien pack ; `null` pour un slug qui n'est pas un ancien pack. */
export const aliasedPackSuccessors =
  (aliases: () => StickerPackAliases) =>
  (slug: string): readonly string[] | null => {
    const table = aliases();
    return isAliasedStickerPack(table, slug) ? stickerPackSuccessors(table, slug) : null;
  };
