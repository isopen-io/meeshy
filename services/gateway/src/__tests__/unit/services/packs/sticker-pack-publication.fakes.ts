/**
 * Les DOUBLES des témoins de la publication des versions de packs de tiers (#23143) : la table
 * `StickerPackRevision` et le magasin adressé des actifs publiés, en mémoire.
 *
 * Comme le double partagé (`sticker-packs.harness.ts`), ils REFUSENT ce que le vrai client refuse : une
 * seconde version sous le même `(slug, rev)`, ou une seconde version pour la même proposition, lève `P2002`
 * (les index uniques de `2026-12-11-sticker-pack-revision-indexes.mongodb.js`), et un filtre qu'ils ne
 * savent pas lire LÈVE au lieu de tout laisser passer.
 */
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import type { StickerPackAssetStore } from '../../../../services/packs/stickerPackAssets';

export const sha256Hex = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

export type RevisionRow = {
  readonly id: string;
  readonly slug: string;
  readonly rev: number;
  readonly packId: string;
  readonly submitterId: string;
  readonly manifestJson: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly publishedAt: Date;
};

type Select = Readonly<Record<string, boolean>>;
type RevisionWhere = { readonly slug_rev?: { readonly slug: string; readonly rev: number }; readonly packId?: string; readonly slug?: string };

const uniqueViolation = () => Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });

const project = (row: RevisionRow, select?: Select): Partial<RevisionRow> =>
  select === undefined ? row : Object.fromEntries(Object.keys(select).filter((key) => select[key]).map((key) => [key, row[key as keyof RevisionRow]]));

function uniqueHit(rows: readonly RevisionRow[], where: RevisionWhere): RevisionRow | undefined {
  const keys = Object.keys(where).join();
  if (keys === 'slug_rev' && where.slug_rev !== undefined) {
    const { slug, rev } = where.slug_rev;
    return rows.find((row) => row.slug === slug && row.rev === rev);
  }
  if (keys === 'packId') return rows.find((row) => row.packId === where.packId);
  throw new Error(`double Prisma : clé unique « ${keys} » non modélisée sur StickerPackRevision`);
}

/** La table des versions publiées : `rows` est ce que la base garde, `reads` compte ses lectures. */
export function revisionTable(seed: readonly RevisionRow[] = []) {
  const rows: RevisionRow[] = [...seed];
  const reads = { count: 0 };
  let seq = 0;
  const stickerPackRevision = {
    findUnique: async ({ where, select }: { where: RevisionWhere; select?: Select }) => {
      reads.count += 1;
      const hit = uniqueHit(rows, where);
      return hit === undefined ? null : project(hit, select);
    },
    findFirst: async ({ where, orderBy, select }: { where: RevisionWhere; orderBy?: Readonly<Record<string, 'asc' | 'desc'>>; select?: Select }) => {
      reads.count += 1;
      if (Object.keys(where).join() !== 'slug') throw new Error('double Prisma : filtre de version non modélisé');
      if (orderBy !== undefined && JSON.stringify(orderBy) !== JSON.stringify({ rev: 'desc' })) throw new Error('double Prisma : tri de version non modélisé');
      const hits = rows.filter((row) => row.slug === where.slug).sort((a, b) => b.rev - a.rev);
      return hits[0] === undefined ? null : project(hits[0], select);
    },
    create: async ({ data, select }: { data: Omit<RevisionRow, 'id' | 'publishedAt'> & { publishedAt?: Date }; select?: Select }) => {
      if (rows.some((row) => (row.slug === data.slug && row.rev === data.rev) || row.packId === data.packId)) throw uniqueViolation();
      const row: RevisionRow = { publishedAt: new Date('2026-12-11T08:00:00.000Z'), ...data, id: `68d0000000000000000${String((seq += 1)).padStart(5, '0')}` };
      rows.push(row);
      return project(row, select);
    },
  };
  return { rows, reads, stickerPackRevision };
}

/** Le magasin des actifs publiés, en mémoire : `<sha16>.<ext>` → octets, écrits une fois pour toutes. */
export function memoryAssetStore(): StickerPackAssetStore & { readonly kept: Map<string, Buffer> } {
  const kept = new Map<string, Buffer>();
  return {
    kept,
    keep: async ({ file, bytes, sha256 }) => {
      const existing = kept.get(file);
      if (existing === undefined) {
        kept.set(file, bytes);
        return 'kept';
      }
      return sha256Hex(existing) === sha256 ? 'kept' : 'collision';
    },
    has: async (file) => kept.has(file),
    read: async (file) => kept.get(file) ?? null,
  };
}

/** Une VRAIE image PNG, carrée et translucide : celle que le portail des actifs convertit en WebP. */
export const pngOf = (red: number, green: number, blue: number, side = 64): Promise<Buffer> =>
  sharp({ create: { width: side, height: side, channels: 4, background: { r: red, g: green, b: blue, alpha: 0.8 } } })
    .png()
    .toBuffer();
