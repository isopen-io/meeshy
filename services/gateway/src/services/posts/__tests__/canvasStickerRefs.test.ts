/**
 * Une SCÈNE porte des stickers par référence (#23142, G4b) : chaque `ref` posée sur un objet sticker est
 * admise par la porte des messages, réécrite champ par champ, et le reste de l'objet — mouvement,
 * transformation, image de repli — reste sur l'objet.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { MEESHY_PUBLISHER } from '@meeshy/shared/types/pack-publisher';
import type { StickerPackItem, StickerPackRevision } from '@meeshy/shared/types/sticker-pack-revision';
import { STICKER_REF_REFUSALS, type CitableUserSticker, type StickerRefAdmissionDeps } from '../../stickers/stickerRefAdmission';
import { admitCanvasStickerRefs, CANVAS_STICKER_REFS_MAX, CANVAS_USER_STICKER_REFS_MAX } from '../canvasStickerRefs';

const coucou: StickerPackItem = {
  key: 'coucou',
  titles: { fr: 'Coucou' },
  alt: '👋',
  meaning: { keywords: { fr: ['coucou'] } },
  variants: [{ lang: '*', format: 'lottie', sha256: 'ab'.repeat(32), bytes: 6144 }],
  zones: [],
};
const manifest: StickerPackRevision = {
  pack: 'mee', rev: 1, publisher: MEESHY_PUBLISHER, names: { fr: { name: 'Mee', description: 'Mee.' } },
  categories: [], items: [coucou], combinations: [],
};
const AUTHOR = 'a'.repeat(24);
const PUBLIC_ID = 'c'.repeat(32);
const row: CitableUserSticker = { id: 'd'.repeat(24), userId: AUTHOR, description: null, deletedAt: null, moderationHiddenAt: null };

const deps = (calls: { revisions: number } = { revisions: 0 }): StickerRefAdmissionDeps => ({
  revisions: {
    revision: async (pack, rev) => {
      calls.revisions += 1;
      return pack === 'mee' && rev === 1 ? { manifest, bytes: Buffer.from('{}'), sha256: 'cd'.repeat(32) } : null;
    },
  },
  findUserSticker: async (id) => (id === PUBLIC_ID ? row : null),
  mayReadCited: async () => false,
  markCited: async () => true,
});

const stickerObject = (payload: Record<string, unknown>) => ({
  id: 'o1', kind: 'sticker', anchor: { t: 'free', x: 0.5, y: 0.5 }, plane: 'fg', z: 1,
  transform: { scale: 1, rotation: 12, opacity: 1 }, timing: { keyframes: [{ time: 0, x: 0.1 }] }, payload,
});
const canvasOf = (...objects: unknown[]) => ({ v: 3, scenes: [{ id: 's1', objects }] });
const PACK_REF = { kind: 'pack', pack: 'mee', rev: 1, key: 'coucou', alt: 'FALSIFIÉ', espion: 1 };

describe('admitCanvasStickerRefs', () => {
  it('une scène sans référence est rendue TELLE QUELLE, sans aucune lecture', async () => {
    const calls = { revisions: 0 };
    const canvas = canvasOf(stickerObject({ emoji: '🔥', postMediaId: 'm1' }));
    const outcome = await admitCanvasStickerRefs(() => deps(calls), { storyEffects: canvas, authorId: AUTHOR });
    expect(outcome).toEqual({ kind: 'admitted', storyEffects: canvas, citations: [] });
    expect(calls.revisions).toBe(0);
  });

  it('la référence d’un objet sticker est admise et RÉÉCRITE ; le mouvement et l’image de repli restent sur l’objet', async () => {
    const outcome = await admitCanvasStickerRefs(() => deps(), {
      storyEffects: canvasOf(stickerObject({ ref: PACK_REF, emoji: '👋', animation: 'wobble' })),
      authorId: AUTHOR,
    });
    expect(outcome.kind).toBe('admitted');
    if (outcome.kind !== 'admitted') return;
    const object = (outcome.storyEffects as ReturnType<typeof canvasOf>).scenes[0]!.objects[0] as ReturnType<typeof stickerObject>;
    expect(object.payload).toEqual({ ref: { kind: 'pack', pack: 'mee', rev: 1, key: 'coucou', alt: '👋' }, emoji: '👋', animation: 'wobble' });
    expect(object.transform.rotation).toBe(12);
    expect(object.timing.keyframes).toHaveLength(1);
  });

  it('une clé inexistante refuse la scène entière', async () => {
    const outcome = await admitCanvasStickerRefs(() => deps(), {
      storyEffects: canvasOf(stickerObject({ ref: { ...PACK_REF, key: 'inconnu' } })),
      authorId: AUTHOR,
    });
    expect(outcome).toEqual(expect.objectContaining({ kind: 'refused', code: STICKER_REF_REFUSALS.unknownPackItem }));
  });

  it('une référence malformée refuse la scène', async () => {
    const outcome = await admitCanvasStickerRefs(() => deps(), {
      storyEffects: canvasOf(stickerObject({ ref: { kind: 'pack', pack: 'mee' } })),
      authorId: AUTHOR,
    });
    expect(outcome).toEqual(expect.objectContaining({ kind: 'refused', code: STICKER_REF_REFUSALS.malformed }));
  });

  it('un sticker de bibliothèque est cité par la publication, une fois même posé deux fois', async () => {
    const userRef = { kind: 'user', id: PUBLIC_ID, alt: 'chat' };
    const outcome = await admitCanvasStickerRefs(() => deps(), {
      storyEffects: canvasOf(stickerObject({ ref: userRef }), { ...stickerObject({ ref: userRef }), id: 'o2' }),
      authorId: AUTHOR,
    });
    expect(outcome.kind).toBe('admitted');
    if (outcome.kind !== 'admitted') return;
    expect(outcome.citations).toEqual([{ stickerId: PUBLIC_ID }]);
  });

  it('une référence d’emoji passe par sa seule clé, sans lecture', async () => {
    const calls = { revisions: 0 };
    const outcome = await admitCanvasStickerRefs(() => deps(calls), {
      storyEffects: canvasOf(stickerObject({ ref: { kind: 'emoji', key: '1f44b', espion: 1 } })),
      authorId: AUTHOR,
    });
    expect(outcome.kind).toBe('admitted');
    if (outcome.kind !== 'admitted') return;
    const object = (outcome.storyEffects as ReturnType<typeof canvasOf>).scenes[0]!.objects[0] as ReturnType<typeof stickerObject>;
    expect(object.payload.ref).toEqual({ kind: 'emoji', key: '1f44b' });
    expect(calls.revisions).toBe(0);
  });

  it('une scène v1 (`stickerObjects`) suit la même loi', async () => {
    const outcome = await admitCanvasStickerRefs(() => deps(), {
      storyEffects: { stickerObjects: [{ id: 's', x: 0.2, ref: PACK_REF }] },
      authorId: AUTHOR,
    });
    expect(outcome.kind).toBe('admitted');
    if (outcome.kind !== 'admitted') return;
    expect((outcome.storyEffects as { stickerObjects: Array<Record<string, unknown>> }).stickerObjects[0]).toEqual({
      id: 's', x: 0.2, ref: { kind: 'pack', pack: 'mee', rev: 1, key: 'coucou', alt: '👋' }, emoji: '👋',
    });
  });

  it(`au-delà de ${CANVAS_STICKER_REFS_MAX} références, la scène est refusée sans rien lire`, async () => {
    const calls = { revisions: 0 };
    const objects = Array.from({ length: CANVAS_STICKER_REFS_MAX + 1 }, (_, i) => ({ ...stickerObject({ ref: PACK_REF }), id: `o${i}` }));
    const outcome = await admitCanvasStickerRefs(() => deps(calls), { storyEffects: canvasOf(...objects), authorId: AUTHOR });
    expect(outcome).toEqual(expect.objectContaining({ kind: 'refused', code: STICKER_REF_REFUSALS.malformed }));
    expect(calls.revisions).toBe(0);
  });

  it('`ref: null` vaut absent, comme pour un message : la scène passe, telle quelle', async () => {
    const canvas = canvasOf(stickerObject({ ref: null, emoji: '🔥' }));
    expect(await admitCanvasStickerRefs(() => deps(), { storyEffects: canvas, authorId: AUTHOR })).toEqual({ kind: 'admitted', storyEffects: canvas, citations: [] });
  });

  it(`au-delà de ${CANVAS_USER_STICKER_REFS_MAX} stickers de bibliothèque distincts, refusée sans rien lire`, async () => {
    const calls = { revisions: 0 };
    const objects = Array.from({ length: CANVAS_USER_STICKER_REFS_MAX + 1 }, (_, i) =>
      ({ ...stickerObject({ ref: { kind: 'user', id: i.toString(16).padStart(32, '0'), alt: 'x' } }), id: `o${i}` }));
    const outcome = await admitCanvasStickerRefs(() => deps(calls), { storyEffects: canvasOf(...objects), authorId: AUTHOR });
    expect(outcome).toEqual(expect.objectContaining({ kind: 'refused', code: STICKER_REF_REFUSALS.malformed }));
  });

  it('le PREMIER refus arrête tout : la référence suivante ne se lit pas', async () => {
    const calls = { revisions: 0 };
    const outcome = await admitCanvasStickerRefs(() => deps(calls), {
      storyEffects: canvasOf(stickerObject({ ref: { ...PACK_REF, rev: 9 } }), { ...stickerObject({ ref: PACK_REF }), id: 'o2' }),
      authorId: AUTHOR,
    });
    expect(outcome.kind).toBe('refused');
    expect(calls.revisions).toBe(1);
  });

  it("un objet sans repli reçoit l'emoji projeté de l'alt, pour l'ancien client", async () => {
    const outcome = await admitCanvasStickerRefs(() => deps(), { storyEffects: canvasOf(stickerObject({ ref: PACK_REF })), authorId: AUTHOR });
    if (outcome.kind !== 'admitted') throw new Error('refusée');
    const object = (outcome.storyEffects as ReturnType<typeof canvasOf>).scenes[0]!.objects[0] as ReturnType<typeof stickerObject>;
    expect(object.payload.emoji).toBe('👋');
  });

  it("un objet qui a déjà son image de repli ne reçoit pas d'emoji", async () => {
    const outcome = await admitCanvasStickerRefs(() => deps(), { storyEffects: canvasOf(stickerObject({ ref: PACK_REF, postMediaId: 'm1' })), authorId: AUTHOR });
    if (outcome.kind !== 'admitted') throw new Error('refusée');
    const object = (outcome.storyEffects as ReturnType<typeof canvasOf>).scenes[0]!.objects[0] as ReturnType<typeof stickerObject>;
    expect(object.payload.emoji).toBeUndefined();
  });
});
