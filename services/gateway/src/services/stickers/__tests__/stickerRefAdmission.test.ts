/**
 * L'ADMISSION D'UNE RÉFÉRENCE DE STICKER à l'envoi (#23142, #23146) : la passerelle n'admet que ce
 * qu'elle sait prouver, et réécrit la référence champ par champ.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { MEESHY_PUBLISHER } from '@meeshy/shared/types/pack-publisher';
import type { StickerTextZone } from '@meeshy/shared/types/sticker-pack';
import type { StickerPackItem, StickerPackRevision } from '@meeshy/shared/types/sticker-pack-revision';
import type { StickerReader } from '../stickerFileSignature';
import type { StickerPackRevisionFile } from '../StickerPackRevisions';
import {
  admitStickerRef,
  STICKER_REF_REFUSALS,
  type CitableUserSticker,
  type StickerRefAdmissionDeps,
} from '../stickerRefAdmission';

const zone = (slot: string, maxLength: number, defaultText: string, y: number): StickerTextZone => ({
  slot,
  label: slot,
  box: { x: 0, y, width: 512, height: 128 },
  defaultText,
  maxLength,
  maxLines: 2,
  minFontSize: 14,
  maxFontSize: 48,
  color: '#000000',
  weight: 'regular',
  align: 'center',
});

const variant = (lang: string) => ({ lang, format: 'lottie' as const, sha256: 'ab'.repeat(32), bytes: 6144 });

const soleil: StickerPackItem = {
  key: 'instant-soleil',
  titles: { fr: 'Soleil', en: 'Sunshine' },
  alt: '☀️',
  meaning: { keywords: { fr: ['soleil'] } },
  variants: [variant('fr'), variant('*')],
  zones: [zone('temp', 4, '20°', 0), zone('ville', 12, 'Paris', 128)],
};

const coucou: StickerPackItem = {
  key: 'coucou',
  titles: { fr: 'Coucou', en: 'Hello' },
  alt: '👋',
  meaning: { keywords: { fr: ['coucou'] } },
  variants: [variant('*')],
  zones: [],
};

const manifestOf = (pack: string, rev: number, items: readonly StickerPackItem[], price?: number): StickerPackRevision => ({
  pack,
  rev,
  publisher: MEESHY_PUBLISHER,
  names: { fr: { name: 'Mee', description: 'Mee.' } },
  categories: [],
  items,
  combinations: [],
  ...(price !== undefined ? { price } : {}),
});

const fileOf = (manifest: StickerPackRevision): StickerPackRevisionFile => ({ manifest, bytes: Buffer.from('{}'), sha256: 'cd'.repeat(32) });

const OWNER = 'a'.repeat(24);
const STRANGER = 'b'.repeat(24);
const PUBLIC_ID = 'c'.repeat(32);

const libraryRow = (over: Partial<CitableUserSticker> = {}): CitableUserSticker => ({
  id: 'd'.repeat(24),
  userId: OWNER,
  description: 'un chat qui danse',
  deletedAt: null,
  moderationHiddenAt: null,
  ...over,
});

type World = {
  readonly deps: StickerRefAdmissionDeps;
  readonly marked: () => readonly string[];
};

const worldOf = (over: {
  readonly manifests?: readonly StickerPackRevision[];
  readonly sticker?: CitableUserSticker | null;
  readonly readable?: boolean;
  readonly markSucceeds?: boolean;
} = {}): World => {
  const manifests = over.manifests ?? [manifestOf('mee', 3, [soleil, coucou])];
  const marks: string[] = [];
  return {
    deps: {
      revisions: { revision: async (slug, rev) => {
        const found = manifests.find((manifest) => manifest.pack === slug && manifest.rev === rev);
        return found === undefined ? null : fileOf(found);
      } },
      findUserSticker: async (publicId) => (publicId === PUBLIC_ID ? (over.sticker === undefined ? libraryRow() : over.sticker) : null),
      mayReadCited: async () => over.readable ?? false,
      markCited: async (rowId) => {
        marks.push(rowId);
        return over.markSucceeds ?? true;
      },
      now: () => new Date('2026-12-11T12:00:00Z'),
    },
    marked: () => [...marks],
  };
};

const owner: StickerReader = { kind: 'user', userId: OWNER };
const stranger: StickerReader = { kind: 'user', userId: STRANGER };

const packRef = (over: Record<string, unknown> = {}) => ({ kind: 'pack', pack: 'mee', rev: 3, key: 'instant-soleil', alt: '☀️', ...over });

describe('admitStickerRef — une référence de pack se prouve par le manifeste de sa version', () => {
  it('admet un item qui existe, et compose le texte du message depuis ses zones', async () => {
    const outcome = await admitStickerRef(worldOf().deps, {
      sticker: { ref: packRef({ slots: { temp: '31°', ville: 'Dakar' }, lang: 'fr' }) },
      sender: owner,
      senderLang: 'fr',
    });
    expect(outcome).toEqual({
      kind: 'admitted',
      sticker: { emoji: '☀️', ref: { kind: 'pack', pack: 'mee', rev: 3, key: 'instant-soleil', alt: '☀️', lang: 'fr', slots: { temp: '31°', ville: 'Dakar' } } },
      text: { text: '31°\nDakar', lang: null },
      citation: null,
    });
  });

  it('sans zone, le texte du message est le titre de l’item dans la langue de l’expéditeur', async () => {
    const outcome = await admitStickerRef(worldOf().deps, { sticker: { ref: packRef({ key: 'coucou', alt: '👋' }) }, sender: owner, senderLang: 'en' });
    expect(outcome).toMatchObject({ kind: 'admitted', text: { text: 'Hello', lang: 'en' } });
  });

  it('réécrit un alt falsifié depuis le manifeste', async () => {
    const outcome = await admitStickerRef(worldOf().deps, { sticker: { ref: packRef({ key: 'coucou', alt: '💩' }) }, sender: owner, senderLang: 'fr' });
    expect(outcome).toMatchObject({ kind: 'admitted', sticker: { emoji: '👋', ref: { alt: '👋' } } });
  });

  it('retire les clés étrangères de la référence et du descripteur', async () => {
    const outcome = await admitStickerRef(worldOf().deps, {
      sticker: { ref: { ...packRef({ key: 'coucou', alt: '👋' }), url: 'https://evil.example/x.png', sha256: 'ff' }, animation: 'pulse', extra: 1 },
      sender: owner,
      senderLang: 'fr',
    });
    expect(outcome).toMatchObject({ kind: 'admitted' });
    expect(outcome.kind === 'admitted' ? outcome.sticker : null).toEqual({ emoji: '👋', ref: { kind: 'pack', pack: 'mee', rev: 3, key: 'coucou', alt: '👋' } });
  });

  it.each([
    ['une version inexistante', packRef({ rev: 4 })],
    ['un pack inexistant', packRef({ pack: 'inconnu' })],
    ['une clé inexistante', packRef({ key: 'absent' })],
    ['une variante que l’item ne sert pas', packRef({ lang: 'de' })],
    ['un texte qui ne loge pas dans sa zone', packRef({ slots: { temp: '31°C!' } })],
    ['un texte pour une zone que l’item n’a pas', packRef({ slots: { pays: 'Sénégal' } })],
  ])('refuse %s', async (_label, ref) => {
    const outcome = await admitStickerRef(worldOf().deps, { sticker: { ref }, sender: owner, senderLang: 'fr' });
    expect(outcome).toEqual({ kind: 'refused', code: STICKER_REF_REFUSALS.unknownPackItem });
  });

  it('refuse un item d’un pack payant (fail-closed : la possession ne se lit pas encore)', async () => {
    const world = worldOf({ manifests: [manifestOf('mee', 3, [coucou], 199)] });
    const outcome = await admitStickerRef(world.deps, { sticker: { ref: packRef({ key: 'coucou', alt: '👋' }) }, sender: owner, senderLang: 'fr' });
    expect(outcome).toEqual({ kind: 'refused', code: STICKER_REF_REFUSALS.unknownPackItem });
  });
});

describe('admitStickerRef — une référence est tout le sticker', () => {
  it.each(['templateId', 'slots', 'emoji', 'stickerId'])('refuse une référence posée à côté d’un %s hérité', async (field) => {
    const legacy: Record<string, unknown> = { templateId: 'cadre', slots: { a: 'b' }, emoji: '👋', stickerId: 'e'.repeat(24) };
    const outcome = await admitStickerRef(worldOf().deps, {
      sticker: { ref: packRef({ key: 'coucou', alt: '👋' }), [field]: legacy[field] },
      sender: owner,
      senderLang: 'fr',
    });
    expect(outcome).toEqual({ kind: 'refused', code: STICKER_REF_REFUSALS.malformed });
  });

  it('refuse une référence malformée', async () => {
    const outcome = await admitStickerRef(worldOf().deps, { sticker: { ref: { kind: 'pack', pack: 'mee' } }, sender: owner, senderLang: 'fr' });
    expect(outcome).toEqual({ kind: 'refused', code: STICKER_REF_REFUSALS.malformed });
  });

  it('laisse à parseMessageSticker un descripteur hérité et une référence d’emoji', async () => {
    const deps = worldOf().deps;
    await expect(admitStickerRef(deps, { sticker: { templateId: 'cadre' }, sender: owner, senderLang: 'fr' })).resolves.toEqual({ kind: 'not-a-reference' });
    await expect(admitStickerRef(deps, { sticker: { ref: { kind: 'emoji', key: '1f44b' } }, sender: owner, senderLang: 'fr' })).resolves.toEqual({
      kind: 'not-a-reference',
    });
    await expect(admitStickerRef(deps, { sticker: undefined, sender: owner, senderLang: 'fr' })).resolves.toEqual({ kind: 'not-a-reference' });
  });
});

describe('admitStickerRef — un sticker de bibliothèque se cite par son propriétaire, ou par qui le voit déjà', () => {
  const userRef = { kind: 'user', id: PUBLIC_ID, alt: '🐱' };

  it('admet le propriétaire, marque le sticker cité AVANT l’écriture et demande la citation', async () => {
    const world = worldOf();
    const outcome = await admitStickerRef(world.deps, { sticker: { ref: userRef }, sender: owner, senderLang: 'fr' });
    expect(outcome).toEqual({
      kind: 'admitted',
      sticker: { ref: { ...userRef, alt: 'un chat qui danse' } },
      text: { text: 'un chat qui danse', lang: null },
      citation: { stickerId: PUBLIC_ID },
    });
    expect(world.marked()).toEqual(['d'.repeat(24)]);
  });

  it('refuse le sticker d’un autre compte que l’expéditeur ne voit par aucune citation', async () => {
    const world = worldOf({ readable: false });
    const outcome = await admitStickerRef(world.deps, { sticker: { ref: userRef }, sender: stranger, senderLang: 'fr' });
    expect(outcome).toEqual({ kind: 'refused', code: STICKER_REF_REFUSALS.unavailableUserSticker });
    expect(world.marked()).toEqual([]);
  });

  it('un ex-membre qui cite le publicId ailleurs ne se rend pas l’accès', async () => {
    const world = worldOf({ readable: false });
    const outcome = await admitStickerRef(world.deps, { sticker: { ref: userRef }, sender: { kind: 'participant', participantId: 'f'.repeat(24) }, senderLang: 'fr' });
    expect(outcome).toEqual({ kind: 'refused', code: STICKER_REF_REFUSALS.unavailableUserSticker });
    expect(world.marked()).toEqual([]);
  });

  it('admet un transfert : un tiers qui voit déjà le sticker par une citation', async () => {
    const outcome = await admitStickerRef(worldOf({ readable: true }).deps, { sticker: { ref: userRef }, sender: stranger, senderLang: 'fr' });
    expect(outcome).toMatchObject({ kind: 'admitted', citation: { stickerId: PUBLIC_ID } });
  });

  it('le propriétaire qui l’a retiré de sa bibliothèque ne le cite plus qu’à travers une citation', async () => {
    const world = worldOf({ sticker: libraryRow({ deletedAt: new Date('2026-12-01') }), readable: false });
    const outcome = await admitStickerRef(world.deps, { sticker: { ref: userRef }, sender: owner, senderLang: 'fr' });
    expect(outcome).toEqual({ kind: 'refused', code: STICKER_REF_REFUSALS.unavailableUserSticker });
  });

  it.each([
    ['inconnu', null],
    ['retiré par la modération', libraryRow({ moderationHiddenAt: new Date('2026-12-01') })],
  ])('refuse un sticker %s, sous le même code', async (_label, sticker) => {
    const world = worldOf({ sticker, readable: true });
    const outcome = await admitStickerRef(world.deps, { sticker: { ref: userRef }, sender: owner, senderLang: 'fr' });
    expect(outcome).toEqual({ kind: 'refused', code: STICKER_REF_REFUSALS.unavailableUserSticker });
    expect(world.marked()).toEqual([]);
  });

  it('refuse quand la ligne disparaît entre la lecture et la marque', async () => {
    const outcome = await admitStickerRef(worldOf({ markSucceeds: false }).deps, { sticker: { ref: userRef }, sender: owner, senderLang: 'fr' });
    expect(outcome).toEqual({ kind: 'refused', code: STICKER_REF_REFUSALS.unavailableUserSticker });
  });

  it('sans description, l’alt du client reste, projeté en emoji hérité', async () => {
    const outcome = await admitStickerRef(worldOf({ sticker: libraryRow({ description: null }) }).deps, { sticker: { ref: userRef }, sender: owner, senderLang: 'fr' });
    expect(outcome).toMatchObject({ kind: 'admitted', sticker: { emoji: '🐱', ref: userRef } });
  });

  it('une description hors de la loi d’un repli n’est pas recopiée', async () => {
    const outcome = await admitStickerRef(worldOf({ sticker: libraryRow({ description: 'x'.repeat(101) }) }).deps, {
      sticker: { ref: userRef },
      sender: owner,
      senderLang: 'fr',
    });
    expect(outcome).toMatchObject({ kind: 'admitted', text: null });
  });
});

describe('admitStickerRef — un média de fournisseur voyage par référence, sans URL', () => {
  it('admet un GIF KLIPY borné, champ par champ ; son titre est le texte du message, jamais une bulle vide', async () => {
    const ref = { kind: 'provider', provider: 'klipy', media: 'gif', slug: 'happy-cat-123', title: 'Happy cat', width: 480, height: 270 };
    const outcome = await admitStickerRef(worldOf().deps, { sticker: { ref: { ...ref, url: 'https://static.klipy.com/x.gif' } }, sender: owner, senderLang: 'fr' });
    expect(outcome).toEqual({ kind: 'admitted', sticker: { ref }, text: { text: 'Happy cat', lang: null }, citation: null });
  });

  it('refuse un autre fournisseur', async () => {
    const ref = { kind: 'provider', provider: 'giphy', media: 'gif', slug: 'x', title: 'x', width: 10, height: 10 };
    const outcome = await admitStickerRef(worldOf().deps, { sticker: { ref }, sender: owner, senderLang: 'fr' });
    expect(outcome).toEqual({ kind: 'refused', code: STICKER_REF_REFUSALS.malformed });
  });
});
