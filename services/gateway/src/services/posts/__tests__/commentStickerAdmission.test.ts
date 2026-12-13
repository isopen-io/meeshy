/**
 * Un COMMENTAIRE porte une référence de sticker admise par la MÊME porte qu'un message (#23142, G4b).
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { MEESHY_PUBLISHER } from '@meeshy/shared/types/pack-publisher';
import type { StickerPackItem, StickerPackRevision } from '@meeshy/shared/types/sticker-pack-revision';
import { writableMessageSticker } from '../../stickers/messageSticker';
import { STICKER_REF_REFUSALS, type CitableUserSticker, type StickerRefAdmissionDeps } from '../../stickers/stickerRefAdmission';
import { admitCommentSticker } from '../commentStickerAdmission';

const coucou: StickerPackItem = {
  key: 'coucou',
  titles: { fr: 'Coucou', en: 'Hello' },
  alt: '👋',
  meaning: { keywords: { fr: ['coucou'] } },
  variants: [{ lang: '*', format: 'lottie', sha256: 'ab'.repeat(32), bytes: 6144 }],
  zones: [],
};

const manifest: StickerPackRevision = {
  pack: 'mee',
  rev: 1,
  publisher: MEESHY_PUBLISHER,
  names: { fr: { name: 'Mee', description: 'Mee.' } },
  categories: [],
  items: [coucou],
  combinations: [],
};

const COMMENTER = 'a'.repeat(24);
const PUBLIC_ID = 'c'.repeat(32);

const ownRow = (over: Partial<CitableUserSticker> = {}): CitableUserSticker => ({
  id: 'd'.repeat(24),
  userId: COMMENTER,
  description: null,
  deletedAt: null,
  moderationHiddenAt: null,
  ...over,
});

const depsOf = (row: CitableUserSticker | null = null): StickerRefAdmissionDeps => ({
  revisions: {
    revision: async (pack, rev) =>
      pack === manifest.pack && rev === manifest.rev ? { manifest, bytes: Buffer.from('{}'), sha256: 'cd'.repeat(32) } : null,
  },
  findUserSticker: async (publicId) => (publicId === PUBLIC_ID ? row : null),
  mayReadCited: async () => false,
  markCited: async () => true,
});

const packRef = { kind: 'pack', pack: 'mee', rev: 1, key: 'coucou', alt: 'FALSIFIÉ', extra: 'clé étrangère' };

describe('admitCommentSticker', () => {
  it('sans référence, laisse le sticker et le texte tels quels', async () => {
    const outcome = await admitCommentSticker(() => depsOf(), { sticker: { emoji: '🔥' }, content: 'bravo', commenterId: COMMENTER, carriesOtherContent: false });
    expect(outcome).toEqual({ kind: 'unchanged' });
  });

  it('une référence de pack est réécrite depuis le manifeste : alt du manifeste, clé étrangère retirée, texte composé', async () => {
    const outcome = await admitCommentSticker(() => depsOf(), {
      sticker: { ref: packRef },
      content: 'ce que le client a posé',
      commenterId: COMMENTER,
      carriesOtherContent: false,
      lang: 'en',
    });
    expect(outcome.kind).toBe('admitted');
    if (outcome.kind !== 'admitted') return;
    expect(outcome.sticker.ref).toEqual({ kind: 'pack', pack: 'mee', rev: 1, key: 'coucou', alt: '👋' });
    expect(outcome.content).toBe('Hello');
    expect(outcome.citation).toBeNull();
    expect(writableMessageSticker(outcome.sticker)).toBe(outcome.sticker);
  });

  it('une version ou une clé inexistante est refusée', async () => {
    const outcome = await admitCommentSticker(() => depsOf(), {
      sticker: { ref: { ...packRef, key: 'inconnu' } },
      content: '',
      commenterId: COMMENTER,
      carriesOtherContent: false,
    });
    expect(outcome).toEqual(expect.objectContaining({ kind: 'refused', code: STICKER_REF_REFUSALS.unknownPackItem }));
  });

  it('un sticker de bibliothèque du commentateur est admis et sa citation est à ranger', async () => {
    const outcome = await admitCommentSticker(() => depsOf(ownRow()), {
      sticker: { ref: { kind: 'user', id: PUBLIC_ID, alt: 'chat' } },
      content: '',
      commenterId: COMMENTER,
      carriesOtherContent: false,
    });
    expect(outcome.kind).toBe('admitted');
    if (outcome.kind !== 'admitted') return;
    expect(outcome.citation).toEqual({ stickerId: PUBLIC_ID });
  });

  it("le sticker de bibliothèque d'un autre compte est refusé", async () => {
    const outcome = await admitCommentSticker(() => depsOf(ownRow({ userId: 'b'.repeat(24) })), {
      sticker: { ref: { kind: 'user', id: PUBLIC_ID, alt: 'chat' } },
      content: '',
      commenterId: COMMENTER,
      carriesOtherContent: false,
    });
    expect(outcome).toEqual(expect.objectContaining({ kind: 'refused', code: STICKER_REF_REFUSALS.unavailableUserSticker }));
  });

  it('une référence posée à côté d’un média joint est refusée : UNE référence, aucune pièce', async () => {
    const outcome = await admitCommentSticker(() => depsOf(), { sticker: { ref: packRef }, content: '', commenterId: COMMENTER, carriesOtherContent: true });
    expect(outcome).toEqual(expect.objectContaining({ kind: 'refused', code: STICKER_REF_REFUSALS.malformed }));
  });
});
