import { describe, expect, test } from 'bun:test';
import { KERNEL_LIMITS, readKernelKept } from '@meeshy/shared/types/kernel-kept';

import type { Message } from '@/lib/api/types';

import { bytesOf } from './bytes';
import { manifestOf, type KernelIncoming } from './kernel-incoming';
import { prepareKept, type KeptFileReader, type KeptReaders } from './kernel-kept-prepare';
import type { KernelKeptSource } from './kernel-kept-source';
import type { KernelProblem } from './kernel-laws';
import { encodeManifest } from './kernel-manifest';

const KEPT_AT = Date.parse('2026-12-23T10:00:00.000Z');
const attachment = (id: string) => ({ id, fileName: `${id}.jpg`, originalName: `${id}.jpg`, mimeType: 'image/jpeg', fileSize: 3, fileUrl: `/f/${id}` });

const source = (change: Readonly<Record<string, unknown>> = {}, around: Partial<KernelKeptSource> = {}): KernelKeptSource => ({
  message: { id: 'm-1', conversationId: 'c-1', content: 'À demain', originalLanguage: 'fr', messageType: 'image', isEdited: false, translations: [], attachments: [], createdAt: new Date(KEPT_AT - 1000), ...change } as unknown as Message,
  authorName: 'Awa',
  conversationTitle: 'Awa',
  conversationType: 'direct',
  wasE2EE: false,
  languages: ['fr'],
  keptAtMs: KEPT_AT,
  recheck: () => null,
  ...around,
});

const served = (files: Readonly<Record<string, readonly number[]>>): { readonly read: KeptFileReader; readonly asked: readonly string[]; readonly thumbnails: readonly boolean[] } => {
  const asked: string[] = [];
  const thumbnails: boolean[] = [];
  return {
    asked,
    thumbnails,
    read: async ({ id }, { withThumbnail }) => {
      asked.push(id);
      thumbnails.push(withThumbnail);
      const bytes = files[id];
      if (bytes === undefined) return 'offline';
      return { blob: new Blob([bytesOf(bytes)]), ...(withThumbnail ? { thumbnail: bytesOf([0xfb, 0xff, 0xfe]) } : {}) };
    },
  };
};

const prepare = (from: KernelKeptSource, file: KeptFileReader = served({}).read, portrait: KeptReaders['portrait'] = async () => undefined) => prepareKept(from, { file, portrait }, new AbortController().signal);
const ready = (result: KernelIncoming | KernelProblem): KernelIncoming => {
  if (typeof result === 'string') throw new Error(result);
  return result;
};
const bodyOf = (incoming: KernelIncoming) => {
  const reading = readKernelKept(encodeManifest(manifestOf(incoming, 0)), 1);
  if (reading.state !== 'ok' || reading.kind !== 'message') throw new Error(reading.state);
  return reading.body;
};

describe('un message se fige avec ses fichiers (#26055)', () => {
  test('un texte seul occupe le plus petit palier, sans rien lire', async () => {
    const files = served({});
    const incoming = ready(await prepare(source(), files.read));
    expect(incoming.category).toBe('KEPT');
    expect(incoming.source.size).toBe(4096);
    expect(files.asked).toEqual([]);
  });

  test('les fichiers se suivent bout à bout, puis des zéros', async () => {
    const incoming = ready(await prepare(source({ attachments: [attachment('a'), attachment('b')] }), served({ a: [1, 2, 3], b: [4, 5] }).read));
    const content = new Uint8Array(await incoming.source.arrayBuffer());
    expect([...content.slice(0, 7)]).toEqual([1, 2, 3, 4, 5, 0, 0]);
    expect(content).toHaveLength(65_536);
    expect(bodyOf(incoming).pieces.map(({ offset, size, preview, name }) => ({ offset, size, preview, name }))).toEqual([
      { offset: 0, size: 3, preview: '+//+', name: 'a.jpg' },
      { offset: 3, size: 2, preview: '+//+', name: 'b.jpg' },
    ]);
  });

  test('un nouvel essai écrit exactement le même manifeste', async () => {
    const incoming = ready(await prepare(source()));
    expect(encodeManifest(manifestOf(incoming, KEPT_AT + 60_000))).toBe(encodeManifest(manifestOf(incoming, KEPT_AT)));
  });

  test('un fichier qui ne vient pas : rien n’est figé, et les suivants ne se demandent pas', async () => {
    const files = served({ a: [1], c: [3] });
    expect(await prepare(source({ attachments: ['a', 'b', 'c'].map(attachment) }), files.read)).toBe('offline');
    expect(files.asked).toEqual(['a', 'b']);
  });

  test('des fichiers trop lourds ensemble se refusent avant d’en télécharger un seul', async () => {
    const files = served({ a: [1], b: [2] });
    const half = { fileSize: KERNEL_LIMITS.maxPlainSize / 2 };
    expect(await prepare(source({ attachments: [{ ...attachment('a'), ...half }, { ...attachment('b'), ...half }, attachment('c')] }), files.read)).toBe('message-too-large');
    expect(files.asked).toEqual([]);
  });

  test('un fichier vide ne se garde pas', async () => expect(await prepare(source({ attachments: [attachment('a')] }), served({ a: [] }).read)).toBe('generic'));

  test('quatre vignettes au plus', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const files = served(Object.fromEntries(ids.map((id) => [id, [1]])));
    await prepare(source({ attachments: ids.map(attachment) }), files.read);
    expect(files.thumbnails).toEqual([true, true, true, true, false]);
  });

  test('les vignettes partent avant qu’un long texte soit refusé, et le texte reste entier', async () => {
    const text = 'a'.repeat(KERNEL_LIMITS.maxManifestJsonBytes - 2_000);
    const heavy: KeptFileReader = async () => ({ blob: new Blob(['x']), thumbnail: bytesOf(Array.from({ length: 3_000 }, () => 7)) });
    const incoming = ready(await prepare(source({ content: text, attachments: [attachment('a')] }), heavy));
    expect(incoming.message?.body.text?.content).toBe(text);
    expect(incoming.message?.body.pieces.map((piece) => 'preview' in piece)).toEqual([false]);
  });

  test('le visage de l’auteur part avec la copie, celui que la conversation montre (#26550)', async () => {
    const asked: string[] = [];
    const portrait: KeptReaders['portrait'] = async (address) => {
      asked.push(address);
      return bytesOf([0xfb, 0xff, 0xfe]);
    };
    const sender = { type: 'user', userId: 'u-awa', avatar: ' ', user: { id: 'u-awa', username: 'awa', avatar: '/f/awa.jpg' } };
    expect(bodyOf(ready(await prepare(source({ sender }), undefined, portrait))).author).toEqual({ displayName: 'Awa', userId: 'u-awa', username: 'awa', avatar: '+//+' });
    expect(bodyOf(ready(await prepare(source(), undefined, portrait))).author).toEqual({ displayName: 'Awa' });
    expect(asked).toEqual(['/f/awa.jpg']);
  });

  test('sans visage sous la main, le message se garde quand même', async () => {
    const author = { displayName: 'Awa', userId: 'u-awa' };
    const sender = { type: 'user', userId: 'u-awa', avatar: '/f/awa.jpg' };
    expect(bodyOf(ready(await prepare(source({ sender })))).author).toEqual(author);
  });

  test('le visage part avant qu’un long texte soit refusé', async () => {
    const text = 'a'.repeat(KERNEL_LIMITS.maxManifestJsonBytes - 2_000);
    const heavy: KeptReaders['portrait'] = async () => bytesOf(Array.from({ length: 3_000 }, () => 7));
    const { author, text: kept } = bodyOf(ready(await prepare(source({ content: text, sender: { type: 'user', userId: 'u-awa', avatar: '/f/awa.jpg' } }), undefined, heavy)));
    expect([author.avatar, kept?.content]).toEqual([undefined, text]);
  });

  test('un texte qui ne tient pas se refuse, jamais coupé', async () => {
    expect(await prepare(source({ content: 'a'.repeat(KERNEL_LIMITS.maxManifestJsonBytes) }))).toBe('message-too-large');
  });

  const poll = { question: 'On mange où ?', options: [{ id: 'o1', text: 'Ici', votes: 2 }], myOptionIds: ['o1'], closesAt: null, closedAt: null } as unknown as NonNullable<KernelKeptSource['poll']>;

  test('un sondage dont l’écran n’a pas encore les réponses les lit avant de se figer (#26055)', async () => {
    const incoming = ready(await prepare(source({ messageType: 'poll' }, { readPoll: async () => poll })));
    expect(bodyOf(incoming).poll).toEqual({ question: 'On mange où ?', options: [{ text: 'Ici', votes: 2, mine: true }] });
  });

  test('ses réponses ne viennent pas : rien ne se garde, et réessayer les redemande', async () => {
    let asked = 0;
    const from = source({ messageType: 'poll' }, { readPoll: async () => ((asked += 1) === 1 ? 'offline' : poll) });
    expect(await prepare(from)).toBe('offline');
    expect(bodyOf(ready(await prepare(from))).poll?.question).toBe('On mange où ?');
    expect(await prepare(source({ messageType: 'poll' }))).toBe('generic');
  });

  for (const [label, change] of [
    ['une photo dont la pièce n’est plus là', { messageType: 'image' }],
    ['une épingle sans lieu', { messageType: 'location', attachments: [{ ...attachment('pin'), mimeType: 'application/x-location' }] }],
    ['un lieu sans sa fiche', { messageType: 'location' }],
    ['un sticker dont rien ne dit l’image', { messageType: 'sticker', sticker: { stickerId: 's1' } }],
  ] as readonly (readonly [string, Readonly<Record<string, unknown>>])[]) {
    test(`${label}, sans un mot à côté : rien ne se garde, plutôt qu’une copie vide`, async () => {
      expect(await prepare(source({ content: ' ', ...change }))).toBe('kept:gone');
    });
  }

  test('sa pièce retirée, une photo qui avait une légende garde ce que le fil montre encore', async () => {
    expect(bodyOf(ready(await prepare(source({ messageType: 'image', content: 'La plage' })))).text?.content).toBe('La plage');
  });

  test('ce que l’écran montre déjà d’un sondage ne se redemande pas', async () => {
    const readPoll = async (): Promise<never> => Promise.reject(new Error('redemandé'));
    expect(bodyOf(ready(await prepare(source({ messageType: 'poll' }, { poll, readPoll })))).poll?.question).toBe('On mange où ?');
    expect(bodyOf(ready(await prepare(source({}, { readPoll })))).poll).toBeUndefined();
  });

  test('le portillon se lit avant tout téléchargement', async () => {
    const files = served({ a: [1] });
    const readPoll = async (): Promise<never> => Promise.reject(new Error('demandé'));
    expect(await prepare(source({ messageType: 'poll', attachments: [attachment('a')] }, { recheck: () => 'gone', readPoll }), files.read)).toBe('kept:gone');
    expect(files.asked).toEqual([]);
  });
});
