/**
 * #23143 — LES VERSIONS PUBLIÉES DES PACKS DE TIERS, LUES EN BASE SOUS LA MÊME INTERFACE QUE LE REGISTRE
 * OFFICIEL (`StickerPackRevisions`).
 *
 * - une version se sert à l'octet, vérifiée contre son empreinte et son poids, jugée par
 *   `readStickerPackRevision`, et doit se dire de CE pack et de CETTE version ;
 * - la version COURANTE d'un pack de tiers est sa plus haute ;
 * - le registre officiel est lu D'ABORD : un slug qu'il nomme ne se lit jamais en base, quoi qu'elle garde.
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { buildPackIndex } from '../../../../services/packs/PackIndex';
import {
  communityStickerPackRevisions,
  layeredStickerPackRevisions,
  officialStickerPackRevisions,
  readStickerPackRevisionFile,
  type CommunityStickerPackRevisionsDb,
} from '../../../../services/stickers/StickerPackRevisions';
import { revisionTable, sha256Hex, type RevisionRow } from './sticker-pack-publication.fakes';
import { shelve, stickerManifestBytes, stickerRegistryEntry, type MemoryStore } from './sticker-pack-revisions.fixtures';

const ALICE = '68b0000000000000000000a1';

const rowOf = (bytes: Buffer, over: Partial<RevisionRow> = {}): RevisionRow => {
  const manifest = JSON.parse(bytes.toString('utf8')) as { readonly pack: string; readonly rev: number };
  return {
    id: `68d0000000000000000000${String(manifest.rev).padStart(2, '0')}`,
    slug: manifest.pack,
    rev: manifest.rev,
    packId: `68b00000000000000000${String(manifest.rev).padStart(4, '0')}`,
    submitterId: ALICE,
    manifestJson: bytes.toString('utf8'),
    sha256: sha256Hex(bytes),
    bytes: bytes.length,
    publishedAt: new Date('2026-12-11T08:00:00.000Z'),
    ...over,
  };
};

const dbOf = (table: ReturnType<typeof revisionTable>): CommunityStickerPackRevisionsDb => table as unknown as CommunityStickerPackRevisionsDb;

describe('communityStickerPackRevisions — les versions gardées en base', () => {
  it('sert une version à l’octet, avec l’empreinte de ces octets', async () => {
    const bytes = stickerManifestBytes({ pack: 'chats', rev: 1 });
    const revisions = communityStickerPackRevisions({ prisma: dbOf(revisionTable([rowOf(bytes)])) });
    const file = await revisions.revision('chats', 1);
    expect(file?.bytes.equals(bytes)).toBe(true);
    expect(file?.sha256).toBe(sha256Hex(bytes));
    expect(file?.manifest).toMatchObject({ pack: 'chats', rev: 1 });
    expect(await revisions.revision('chats', 2)).toBeNull();
    expect(await revisions.revision('autre', 1)).toBeNull();
  });

  it('ne sert jamais une version altérée, ni une version qui se dit une autre', async () => {
    const bytes = stickerManifestBytes({ pack: 'chats', rev: 1 });
    const other = stickerManifestBytes({ pack: 'chats', rev: 7 });
    const table = revisionTable([
      rowOf(bytes, { sha256: sha256Hex(Buffer.from('autre chose')) }),
      { ...rowOf(other), rev: 2, packId: '68b0000000000000000000ff' },
    ]);
    const revisions = communityStickerPackRevisions({ prisma: dbOf(table) });
    expect(await revisions.revision('chats', 1)).toBeNull();
    expect(await revisions.revision('chats', 2)).toBeNull();
  });

  it('la version courante d’un pack de tiers est sa plus haute', async () => {
    const table = revisionTable([rowOf(stickerManifestBytes({ pack: 'chats', rev: 1 })), rowOf(stickerManifestBytes({ pack: 'chats', rev: 2 }))]);
    const revisions = communityStickerPackRevisions({ prisma: dbOf(table) });
    expect((await revisions.current('chats'))?.manifest.rev).toBe(2);
    expect(await revisions.current('inconnu')).toBeNull();
  });

  it('garde en mémoire une version lue, jamais une version absente : celle qui se publie ensuite se lit aussitôt', async () => {
    const table = revisionTable([rowOf(stickerManifestBytes({ pack: 'chats', rev: 1 }))]);
    const revisions = communityStickerPackRevisions({ prisma: dbOf(table) });
    await revisions.revision('chats', 1);
    const reads = table.reads.count;
    expect(await revisions.revision('chats', 1)).not.toBeNull();
    expect(table.reads.count).toBe(reads);

    expect(await revisions.revision('chats', 2)).toBeNull();
    table.rows.push(rowOf(stickerManifestBytes({ pack: 'chats', rev: 2 })));
    expect((await revisions.revision('chats', 2))?.manifest.rev).toBe(2);
  });
});

describe('layeredStickerPackRevisions — le registre officiel, PUIS la base', () => {
  const official = () => {
    const store: MemoryStore = new Map();
    const coucou = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 2 }));
    const index = buildPackIndex({
      registries: [[stickerRegistryEntry('coucou', 2, coucou)]],
      retained: [],
      stickerManifest: (ref) => readStickerPackRevisionFile(store.get(ref.src) ?? null, ref),
    });
    return { index, revisions: officialStickerPackRevisions({ shelf: index, read: async (ref) => store.get(ref.src) ?? null }) };
  };

  it('sert la version officielle d’un slug officiel, et ne lit jamais la base pour lui', async () => {
    const { index, revisions } = official();
    const table = revisionTable([rowOf(stickerManifestBytes({ pack: 'coucou', rev: 2, name: 'Usurpé' })), rowOf(stickerManifestBytes({ pack: 'coucou', rev: 3, name: 'Usurpé' }))]);
    const layered = layeredStickerPackRevisions({ shelf: index, official: revisions, community: communityStickerPackRevisions({ prisma: dbOf(table) }) });
    expect((await layered.revision('coucou', 2))?.manifest.names.fr?.name).toBe('Coucou');
    expect(await layered.revision('coucou', 3)).toBeNull();
    expect((await layered.current('coucou'))?.manifest.rev).toBe(2);
    expect(table.reads.count).toBe(0);
  });

  it('lit en base, sous la même interface, tout slug que le registre officiel ne nomme pas', async () => {
    const { index, revisions } = official();
    const table = revisionTable([rowOf(stickerManifestBytes({ pack: 'chats', rev: 1 })), rowOf(stickerManifestBytes({ pack: 'chats', rev: 2 }))]);
    const layered = layeredStickerPackRevisions({ shelf: index, official: revisions, community: communityStickerPackRevisions({ prisma: dbOf(table) }) });
    expect((await layered.revision('chats', 1))?.manifest.rev).toBe(1);
    expect((await layered.current('chats'))?.manifest.rev).toBe(2);
    expect(await layered.revision('inconnu', 1)).toBeNull();
  });
});
