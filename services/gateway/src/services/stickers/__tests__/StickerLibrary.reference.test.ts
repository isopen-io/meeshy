/**
 * LA BIBLIOTHÈQUE PAR RÉFÉRENCE (#23143, #23150, décision #23141 § 5) : une source se range UNE fois par
 * compte, sous un identifiant OPAQUE, et se retrouve par son identité calculée avant toute conversion.
 *
 * Le portail des actifs est le VRAI (`admitStickerAsset`) : c'est lui qui décide qu'une image devient un
 * WebP de 512 sans métadonnée. La base est le double de `stickerLibraryMemoryDb.ts`, qui distingue un champ
 * absent d'un `null` et applique les unicités partielles comme Mongo.
 *
 * @jest-environment node
 */
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { describe, it, expect } from '@jest/globals';
import { STICKER_LIMITS, isStickerPublicId } from '@meeshy/shared/types/sticker-definition';
import type { StickerLibraryUpdatedEventData } from '@meeshy/shared/types/socketio-events';
import { StickerLibrary, type AddStickerInput } from '../StickerLibrary';
import { admitStickerAsset, type StickerAssetGate } from '../stickerAssetGate';
import { UserStickerCitations } from '../UserStickerCitations';
import { memoryStickerDb, memoryStickerFiles, stickerClock } from './stickerLibraryMemoryDb';

const ALICE = '65f0c0ffee0000000000a11c';
const BOB = '65f0c0ffee0000000000b0b0';
const CONVERSATION = '65f0c0ffee00000000000c01';
const MESSAGE = '65f0c0ffee00000000000e01';

const png = (red: number, edge = 64) =>
  sharp({ create: { width: edge, height: edge, channels: 4, background: { r: red, g: 10, b: 10, alpha: 0.5 } } }).png().toBuffer();

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const sourceOf = (bytes: Buffer) => `sha256:${sha(bytes)}`;

function library(options: { readonly gate?: StickerAssetGate } = {}) {
  const db = memoryStickerDb();
  const disk = memoryStickerFiles();
  const events: StickerLibraryUpdatedEventData[] = [];
  let gateCalls = 0;
  const gate: StickerAssetGate = async (bytes, hint) => {
    gateCalls += 1;
    return (options.gate ?? admitStickerAsset)(bytes, hint);
  };
  const lib = new StickerLibrary({
    prisma: db.prisma,
    files: disk.files,
    gate,
    now: stickerClock(),
    announce: (event) => void events.push(event),
  });
  const citer = new UserStickerCitations({ prisma: db.prisma, now: stickerClock() });
  return { lib, citer, events, gateCalls: () => gateCalls, ...db, ...disk };
}

async function added(lib: StickerLibrary, userId: string, input: AddStickerInput) {
  const outcome = await lib.add(userId, input);
  if (outcome.kind !== 'created' && outcome.kind !== 'existing' && outcome.kind !== 'restored') throw new Error(`refusé : ${outcome.kind}`);
  return outcome;
}

describe('StickerLibrary.add — un téléversement unique, sous un identifiant opaque', () => {
  it('range une source neuve en WebP par le portail, sous un identifiant de 32 hexadécimaux', async () => {
    const { lib, stored } = library();
    const bytes = await png(10, 900);

    const outcome = await added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });

    expect(outcome.kind).toBe('created');
    expect(isStickerPublicId(outcome.id)).toBe(true);
    expect(outcome.sticker).toMatchObject({ publicId: outcome.id, sourceKey: sourceOf(bytes), mimeType: 'image/webp', width: 512, height: 512 });
    const file = stored.get(outcome.sticker.fileUrl);
    expect(file?.subarray(8, 12).toString('ascii')).toBe('WEBP');
    expect(outcome.sticker.sha256).toBe(sha(file!));
  });

  it('l’identifiant ne dérive ni du compte ni de la source : deux comptes, la même source, deux identifiants', async () => {
    const { lib, rows } = library();
    const bytes = await png(20);

    const alices = await added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });
    const bobs = await added(lib, BOB, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });

    expect(bobs.kind).toBe('created');
    expect(bobs.id).not.toBe(alices.id);
    expect(rows).toHaveLength(2);
    expect(alices.id).not.toContain(ALICE.slice(-8));
  });

  it('la même source téléversée deux fois rend le même identifiant, sans repasser par le portail', async () => {
    const { lib, rows, gateCalls } = library();
    const bytes = await png(30);
    const sourceKey = 'genmoji:4F3B9C2E-1A7D-4C55-9E2B-7D1F0A6C3B88';

    const first = await added(lib, ALICE, { bytes, sourceKey, origin: 'paste' });
    const again = await added(lib, ALICE, { bytes: await png(31), sourceKey, origin: 'paste' });

    expect(again).toMatchObject({ kind: 'existing', id: first.id });
    expect(rows).toHaveLength(1);
    expect(gateCalls()).toBe(1);
  });

  it('deux téléversements simultanés de la même source n’en rangent qu’un', async () => {
    const { lib, rows, stored } = library();
    const bytes = await png(35);

    const [one, two] = await Promise.all([
      added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' }),
      added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' }),
    ]);

    expect(one.id).toBe(two.id);
    expect(rows).toHaveLength(1);
    expect(stored.size).toBe(1);
  });

  it('refuse une source neuve quand la bibliothèque est pleine, et rend encore une source déjà rangée', async () => {
    const { lib, rows } = library();
    const kept = await png(40);
    const keptSticker = await added(lib, ALICE, { bytes: kept, sourceKey: sourceOf(kept), origin: 'paste' });
    rows.push(
      ...[...Array(STICKER_LIMITS.maxCount - 1)].map((_, i) => ({
        id: `65f0c0ffee99${String(i).padStart(12, '0')}`,
        userId: ALICE,
        contentHash: `hash-${i}`,
        lastUsedAt: new Date(0),
      })),
    );
    const extra = await png(41);

    expect(await lib.add(ALICE, { bytes: extra, sourceKey: sourceOf(extra), origin: 'paste' })).toEqual({ kind: 'library-full' });
    expect(await lib.add(ALICE, { bytes: kept, sourceKey: sourceOf(kept), origin: 'paste' })).toMatchObject({ kind: 'existing', id: keptSticker.id });
  });

  it('ce qui n’est pas une image est refusé, et rien n’est écrit', async () => {
    const { lib, rows, stored } = library();

    const outcome = await lib.add(ALICE, { bytes: Buffer.from('<svg onload=alert(1)>'), sourceKey: `sha256:${'b'.repeat(64)}`, origin: 'paste' });

    expect(outcome).toEqual({ kind: 'refused', reason: 'not-an-image' });
    expect(rows).toHaveLength(0);
    expect(stored.size).toBe(0);
  });

  it('une image que le portail ne sait pas ramener au format est refusée comme telle', async () => {
    const { lib, rows } = library({ gate: async () => ({ ok: false, format: 'webp', refusals: [{ reason: 'too-complex', path: '' }] }) });
    const bytes = await png(45);

    expect(await lib.add(ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' })).toEqual({ kind: 'refused', reason: 'not-convertible' });
    expect(rows).toHaveLength(0);
  });

  it('garde la description d’un Genmoji qui suit la loi d’un repli, et ignore celle qui ne la suit pas', async () => {
    const { lib } = library();
    const one = await png(50);
    const two = await png(51);

    const described = await added(lib, ALICE, { bytes: one, sourceKey: sourceOf(one), origin: 'paste', description: 'Un chat qui fait la fête' });
    const overlong = await added(lib, ALICE, { bytes: two, sourceKey: sourceOf(two), origin: 'paste', description: 'x'.repeat(101) });

    expect(described.sticker.description).toBe('Un chat qui fait la fête');
    expect(overlong.sticker.description).toBeUndefined();
  });

  it('annonce l’ajout, puis la remontée, aux autres appareils du compte', async () => {
    const { lib, events } = library();
    const bytes = await png(55);

    const first = await added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });
    await added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });

    expect(events.map((event) => event.change)).toEqual(['added', 'promoted']);
    expect(events[0]).toMatchObject({ userId: ALICE, sticker: { publicId: first.id } });
  });
});

describe('StickerLibrary.resolve — « cette source, l’ai-je déjà ? »', () => {
  it('rend null pour une source inconnue, puis l’identifiant une fois rangée', async () => {
    const { lib } = library();
    const bytes = await png(60);

    expect(await lib.resolve(ALICE, sourceOf(bytes))).toBeNull();
    const outcome = await added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });

    expect(await lib.resolve(ALICE, sourceOf(bytes))).toBe(outcome.id);
  });

  /** La résolution précède chaque envoi : une source déjà identifiée se lit, elle ne s'écrit pas. */
  it('une source déjà identifiée se résout sans aucune écriture', async () => {
    const { lib, prisma } = library();
    const bytes = await png(63);
    const outcome = await added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });
    const run = prisma.$runCommandRaw.bind(prisma);
    const commands: unknown[] = [];
    Object.assign(prisma, {
      $runCommandRaw: async (command: Parameters<typeof run>[0]) => {
        commands.push(command);
        return run(command);
      },
    });

    expect(await lib.resolve(ALICE, sourceOf(bytes))).toBe(outcome.id);
    expect(await lib.resolve(ALICE, sourceOf(bytes))).toBe(outcome.id);

    expect(commands).toEqual([]);
  });

  it('ne rend jamais la source d’un autre compte : aucune déduplication entre comptes, aucune fuite d’existence', async () => {
    const { lib } = library();
    const bytes = await png(61);
    await added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });

    expect(await lib.resolve(BOB, sourceOf(bytes))).toBeNull();
  });

  it('retrouve par l’empreinte de ses octets un sticker créé par l’ancienne route, et lui donne un identifiant', async () => {
    const { lib } = library();
    const bytes = await png(62);
    const legacy = await lib.create(ALICE, { bytes, origin: 'paste' });
    if (legacy.kind !== 'created') throw new Error('unreachable');

    const id = await lib.resolve(ALICE, sourceOf(bytes));

    expect(id).not.toBeNull();
    expect(isStickerPublicId(id!)).toBe(true);
  });

  it('une ligne d’avant l’identifiant opaque en reçoit un à la première résolution, et le garde', async () => {
    const { lib, rows } = library();
    const bytes = await png(63);
    rows.push({ id: '65f0c0ffee00000000000aa1', userId: ALICE, contentHash: sha(bytes), filePath: 'stickers/old.png', lastUsedAt: new Date(0) });

    const first = await lib.resolve(ALICE, sourceOf(bytes));
    const second = await lib.resolve(ALICE, sourceOf(bytes));

    expect(isStickerPublicId(first ?? '')).toBe(true);
    expect(second).toBe(first);
    expect(rows[0]?.publicId).toBe(first);
  });

  it('une source neuve venue d’un sticker de l’ancienne route s’y attache : la clé du Genmoji le retrouve ensuite', async () => {
    const { lib, rows } = library();
    const bytes = await png(64);
    const legacy = await lib.create(ALICE, { bytes, origin: 'paste' });
    if (legacy.kind !== 'created') throw new Error('unreachable');
    const sourceKey = 'genmoji:abc-123';

    const outcome = await added(lib, ALICE, { bytes, sourceKey, origin: 'paste' });

    expect(outcome).toMatchObject({ kind: 'existing' });
    expect(rows).toHaveLength(1);
    expect(await lib.resolve(ALICE, sourceKey)).toBe(outcome.id);
  });
});

describe('StickerLibrary — la suppression logique', () => {
  it('un sticker retiré n’est plus résolu, ni listé', async () => {
    const { lib } = library();
    const bytes = await png(70);
    const outcome = await added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });

    expect(await lib.removeByPublicId(ALICE, outcome.id)).toBe(true);

    expect(await lib.resolve(ALICE, sourceOf(bytes))).toBeNull();
    expect(await lib.list(ALICE)).toEqual([]);
    expect(await lib.removeByPublicId(ALICE, outcome.id)).toBe(false);
  });

  it('un sticker qu’aucun message ne cite part tout entier, ligne et fichier', async () => {
    const { lib, rows, stored } = library();
    const bytes = await png(71);
    const outcome = await added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });

    await lib.removeByPublicId(ALICE, outcome.id);

    expect(rows).toHaveLength(0);
    expect(stored.size).toBe(0);
  });

  it('un sticker cité reste gardé, fichier compris, pour ce que les messages ont déjà montré', async () => {
    const { lib, citer, rows, stored } = library();
    const bytes = await png(72);
    const outcome = await added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });
    await citer.record({ stickerId: outcome.id, subject: { kind: 'message', conversationId: CONVERSATION, messageId: MESSAGE } });

    expect(await lib.removeByPublicId(ALICE, outcome.id)).toBe(true);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.deletedAt).toBeInstanceOf(Date);
    expect(stored.size).toBe(1);
    expect(await lib.resolve(ALICE, sourceOf(bytes))).toBeNull();
  });

  it('re-téléverser la source d’un sticker cité et retiré le rend à la bibliothèque, sous le même identifiant', async () => {
    const { lib, citer, events } = library();
    const bytes = await png(73);
    const outcome = await added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });
    await citer.record({ stickerId: outcome.id, subject: { kind: 'message', conversationId: CONVERSATION, messageId: MESSAGE } });
    await lib.removeByPublicId(ALICE, outcome.id);

    const restored = await lib.add(ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });

    expect(restored).toMatchObject({ kind: 'restored', id: outcome.id });
    expect(await lib.resolve(ALICE, sourceOf(bytes))).toBe(outcome.id);
    expect(events.at(-1)?.change).toBe('added');
  });

  it('un autre compte ne retire jamais le sticker d’autrui', async () => {
    const { lib, rows } = library();
    const bytes = await png(74);
    const outcome = await added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });

    expect(await lib.removeByPublicId(BOB, outcome.id)).toBe(false);
    expect(rows[0]?.deletedAt).toBeUndefined();
  });

  it('une panne de l’effacement ne fait pas échouer un retrait qui a eu lieu : il est annoncé, la ligne reste retirée', async () => {
    const { lib, rows, stored, events, prisma } = library();
    const bytes = await png(75);
    const outcome = await added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });
    const run = prisma.$runCommandRaw.bind(prisma);
    Object.assign(prisma, {
      $runCommandRaw: async (command: Parameters<typeof run>[0]) => {
        if ('delete' in command) throw new Error('base indisponible');
        return run(command);
      },
    });

    expect(await lib.removeByPublicId(ALICE, outcome.id)).toBe(true);

    expect(rows[0]?.deletedAt).toBeInstanceOf(Date);
    expect(stored.has(outcome.sticker.fileUrl)).toBe(true);
    expect(events.at(-1)).toMatchObject({ change: 'removed', stickerId: outcome.sticker.id });
    expect(await lib.resolve(ALICE, sourceOf(bytes))).toBeNull();
  });
});

describe('StickerLibrary — le retrait de modération', () => {
  it('un sticker retiré par la modération n’est plus résolu, et sa source ne le ressuscite pas', async () => {
    const { lib, rows } = library();
    const bytes = await png(80);
    const outcome = await added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });
    rows[0] = { ...rows[0]!, moderationHiddenAt: new Date() };

    expect(await lib.resolve(ALICE, sourceOf(bytes))).toBeNull();
    expect(await lib.add(ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' })).toEqual({ kind: 'withdrawn' });
    expect(await lib.create(ALICE, { bytes, origin: 'paste' })).toEqual({ kind: 'withdrawn' });
    expect(await lib.list(ALICE)).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(outcome.kind).toBe('created');
  });

  it('retirer de sa bibliothèque un sticker retiré par la modération garde la ligne et le fichier', async () => {
    const { lib, rows, stored } = library();
    const bytes = await png(81);
    const outcome = await added(lib, ALICE, { bytes, sourceKey: sourceOf(bytes), origin: 'paste' });
    rows[0] = { ...rows[0]!, moderationHiddenAt: new Date() };

    expect(await lib.removeByPublicId(ALICE, outcome.id)).toBe(true);
    expect(rows).toHaveLength(1);
    expect(stored.size).toBe(1);
  });
});
