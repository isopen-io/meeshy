import { describe, expect, test } from 'bun:test';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import type { PollViewerResults } from '@meeshy/shared/types/poll';

import type { Message } from '@/lib/api/types';

import vectors from '../../../../../packages/shared/fixtures/kernel-kept-links.vectors.json';

import { composeKept } from './kernel-kept-compose';
import { previewOf } from './kernel-kept-preview';
import type { KernelKeptSource } from './kernel-kept-source';

const message = (change: Readonly<Record<string, unknown>> = {}): Message =>
  ({
    id: '64f0c0ffee0000000000a001',
    conversationId: '64f0c0ffee0000000000c001',
    senderId: 'p-awa',
    sender: { id: 'p-awa', type: 'user', userId: 'u-awa', displayName: 'Awa', user: { id: 'u-awa', username: 'awa' } },
    content: 'Hello',
    originalLanguage: 'en',
    messageType: 'text',
    messageSource: 'user',
    isEdited: false,
    isViewOnce: false,
    isBlurred: false,
    effectFlags: 0,
    isEncrypted: false,
    translations: [],
    attachments: [],
    createdAt: new Date('2026-12-20T08:30:00.000Z'),
    ...change,
  }) as unknown as Message;

const attachment = (id: string, change: Readonly<Record<string, unknown>> = {}) => ({
  id,
  fileName: `${id}.bin`,
  originalName: `${id}.jpg`,
  mimeType: 'image/jpeg',
  fileSize: 4,
  fileUrl: `/files/${id}`,
  isViewOnce: false,
  isBlurred: false,
  isEncrypted: false,
  ...change,
});

const source = (change: Readonly<Record<string, unknown>> = {}, around: Partial<KernelKeptSource> = {}): KernelKeptSource => ({
  message: message(change),
  authorName: 'Awa',
  conversationTitle: 'Famille',
  conversationType: 'group',
  wasE2EE: false,
  languages: ['fr'],
  keptAtMs: Date.parse('2026-12-23T10:00:00.000Z'),
  recheck: () => null,
  ...around,
});

const body = (change: Readonly<Record<string, unknown>> = {}, around: Partial<KernelKeptSource> = {}) => composeKept(source(change, around)).body;

describe('le corps d’un message gardé (#26055)', () => {
  test('un texte garde ce qui a été écrit, ses traductions, qui, quand et d’où', () => {
    expect(body({ translations: [{ targetLanguage: 'fr', translatedContent: 'Bonjour' }, { targetLanguage: 'es', translatedContent: ' ' }] })).toEqual({
      keptAt: '2026-12-23T10:00:00.000Z',
      sentAt: '2026-12-20T08:30:00.000Z',
      messageType: 'text',
      text: { content: 'Hello', language: 'en', translations: [{ language: 'fr', text: 'Bonjour' }] },
      author: { displayName: 'Awa', userId: 'u-awa', username: 'awa' },
      pieces: [],
      ref: {
        conversationId: '64f0c0ffee0000000000c001',
        messageId: '64f0c0ffee0000000000a001',
        conversationTitle: 'Famille',
        conversationType: 'group',
        wasE2EE: false,
      },
    });
  });

  test('une modification se date ; sans modification, aucune date', () => {
    const editedAt = new Date('2026-12-20T08:31:00.000Z');
    expect(body({ isEdited: true, editedAt }).editedAt).toBe('2026-12-20T08:31:00.000Z');
    expect('editedAt' in body({ editedAt })).toBe(false);
  });

  test('un message sans texte n’en invente pas', () => expect('text' in body({ content: '  ' })).toBe(false));

  test('la conversation chiffrée de bout en bout se dit telle', () => expect(body({}, { wasE2EE: true }).ref.wasE2EE).toBe(true));

  test('un invité se garde sans identifiant de compte', () => {
    expect(body({ sender: { id: 'p-1', type: 'anonymous', displayName: 'Nadia' } }, { authorName: 'Nadia' }).author).toEqual({ displayName: 'Nadia', isGuest: true });
  });

  test('un auteur dont le fil ne sait que le nom ne reçoit aucun identifiant', () => {
    expect(body({ sender: undefined }).author).toEqual({ displayName: 'Awa' });
  });
});

describe('les liens suivis redeviennent l’adresse d’origine', () => {
  const trackingLinks = [{ url: 'https://exemple.org/menu', token: 'Ab_9' }];

  test('dans le texte et dans ses traductions', () => {
    const { text } = body({
      content: 'Le menu : m+Ab_9 et https://meeshy.me/l/Ab_9.',
      trackingLinks,
      translations: [{ targetLanguage: 'en', translatedContent: 'Menu: m+Ab_9' }],
    });
    expect(text?.content).toBe('Le menu : https://exemple.org/menu et https://exemple.org/menu.');
    expect(text?.translations).toEqual([{ language: 'en', text: 'Menu: https://exemple.org/menu' }]);
  });

  test('une traduction encore chiffrée n’en est pas une', () => {
    const translations = [{ targetLanguage: 'fr', translatedContent: 'c2NlbGzDqQ==', isEncrypted: true }, { targetLanguage: 'es', translatedContent: 'Hola' }];
    expect(body({ translations }).text?.translations).toEqual([{ language: 'es', text: 'Hola' }]);
  });

  test('un jeton inconnu reste écrit', () => expect(body({ content: 'm+Zz', trackingLinks }).text?.content).toBe('m+Zz'));
});

describe('les pièces', () => {
  test('chacune garde son rang, son nom et ce qui l’accompagne', () => {
    const { body: kept, media } = composeKept(
      source({
        messageType: 'image',
        content: '',
        attachments: [
          attachment('plage', { width: 4032, height: 0, title: 'Plage', alt: 'A beach', altLanguage: 'en', altTranslations: { fr: { text: 'Une plage' }, de: { text: ' ' } }, caption: 'Hier' }),
          attachment('devis', { originalName: '', fileName: 'devis.pdf', mimeType: 'application/pdf' }),
        ],
      }),
    );
    expect(kept.pieces).toEqual([
      {
        role: 'original',
        mimeType: 'image/jpeg',
        name: 'plage.jpg',
        width: 4032,
        title: 'Plage',
        alt: { text: 'A beach', language: 'en', translations: [{ language: 'fr', text: 'Une plage' }] },
        caption: { text: 'Hier', language: 'en' },
      },
      { role: 'original', mimeType: 'application/pdf', name: 'devis.pdf' },
    ]);
    expect(media.map(({ id }) => id)).toEqual(['plage', 'devis']);
  });

  test('un lien suivi redevient l’adresse d’origine dans les mots d’une pièce aussi', () => {
    const { links, pieces } = vectors.tracked;
    const vector = (field: string) => {
      const found = pieces.find((candidate) => candidate.field === field);
      if (found === undefined) throw new Error(`aucun vecteur pour ${field}`);
      return { ...found, en: found.translated ?? '', enExpected: found.expectedTranslated ?? '' };
    };
    const [title, caption, alt, transcript] = [vector('title'), vector('caption'), vector('alt'), vector('transcript')];
    const file = attachment('voix', {
      title: title.text,
      caption: caption.text,
      alt: alt.text,
      altLanguage: 'fr',
      altTranslations: { en: { text: alt.en } },
      transcription: { type: 'audio', text: transcript.text, language: 'fr' },
      translations: { en: { type: 'audio', transcription: transcript.en, url: '/files/voix-en' } },
    });

    const [kept] = body({ originalLanguage: 'fr', trackingLinks: links, attachments: [file] }).pieces ?? [];

    const spoken = ({ expected, enExpected }: { readonly expected: string; readonly enExpected: string }) => ({
      text: expected,
      language: 'fr',
      translations: [{ language: 'en', text: enExpected }],
    });
    expect(kept).toMatchObject({
      title: title.expected,
      caption: { text: caption.expected, language: 'fr' },
      alt: spoken(alt),
      transcript: spoken(transcript),
    });
  });

  test('un vocal garde sa transcription et ses traductions', () => {
    const voice = attachment('voix', {
      originalName: 'voix.m4a',
      mimeType: 'audio/mp4',
      duration: 4000,
      transcription: { type: 'audio', text: 'See you at eight', language: 'en' },
      translations: { fr: { type: 'audio', transcription: 'À huit heures', url: '/files/voix-fr' }, es: { type: 'audio', transcription: '', url: '/files/voix-es' } },
    });
    const { body: kept, media } = composeKept(source({ messageType: 'audio', content: '', attachments: [voice] }));
    expect(kept.pieces).toEqual([
      {
        role: 'original',
        mimeType: 'audio/mp4',
        name: 'voix.m4a',
        language: 'en',
        durationMs: 4000,
        transcript: { text: 'See you at eight', language: 'en', translations: [{ language: 'fr', text: 'À huit heures' }] },
      },
    ]);
    expect(media).toHaveLength(1);
  });

  test('l’épingle d’un lieu n’est pas un fichier', () => {
    expect(composeKept(source({ attachments: [attachment('pin', { mimeType: 'application/x-location' })] })).media).toEqual([]);
  });
});

describe('lieu, sondage, sticker, transfert', () => {
  test('un lieu fixe', () => {
    const location = { latitude: 3.86, longitude: 11.52, name: 'Marché', address: 'Yaoundé', category: 'market' };
    expect(body({ messageType: 'location', location }).place).toEqual(location);
    expect(body({ messageType: 'location', location: { latitude: 3.86, longitude: 11.52, name: ' ' } }).place).toEqual({ latitude: 3.86, longitude: 11.52 });
  });

  const poll = (change: Partial<PollViewerResults> = {}): PollViewerResults => ({
    pollId: 'p1', messageId: 'a001', conversationId: 'c001', question: 'On mange où ?', multipleChoice: false, anonymous: false, closesAt: null, closedAt: null, totalVoters: 3,
    options: [{ id: 'o1', text: 'Ici', votes: 2, voterParticipantIds: ['p-awa'] }, { id: 'o2', text: 'Là', votes: 1 }],
    myOptionIds: ['o2'],
    ...change,
  });

  test('un sondage garde les comptes montrés et mon choix, jamais qui a voté', () => {
    expect(body({ messageType: 'poll' }, { poll: poll() }).poll).toEqual({
      question: 'On mange où ?',
      options: [{ text: 'Ici', votes: 2, mine: false }, { text: 'Là', votes: 1, mine: true }],
    });
  });

  test('un sondage fini dit quand', () => {
    expect(body({ messageType: 'poll' }, { poll: poll({ closesAt: '2026-12-22T10:00:00Z' }) }).poll?.closedAt).toBe('2026-12-22T10:00:00.000Z');
    expect('closedAt' in (body({ messageType: 'poll' }, { poll: poll({ closesAt: '2026-12-29T10:00:00Z' }) }).poll ?? { closedAt: null })).toBe(false);
  });

  test('un sticker de pack se garde par sa référence, sans son image', () => {
    const ref = { kind: 'pack', pack: 'meeshy-basics', rev: 1, key: 'bravo', alt: 'Bravo' };
    const { body: kept, media } = composeKept(source({ messageType: 'sticker', content: '👏', sticker: { emoji: '👏', ref }, attachments: [attachment('image')] }));
    expect(kept.sticker).toEqual({ ref: ref as never, emoji: '👏', alt: 'Bravo' });
    expect(kept.pieces).toEqual([]);
    expect(media).toEqual([]);
  });

  test('un sticker fait main garde son image', () => {
    const { body: kept, media } = composeKept(source({ messageType: 'sticker', content: '', sticker: { stickerId: 's1' }, attachments: [attachment('image')] }));
    expect(kept.sticker).toEqual({});
    expect(media).toHaveLength(1);
  });

  test('un transfert se dit, sans nommer d’où il vient', () => {
    expect(body({ forwardedFromId: 'm-0', forwardedFromConversation: { id: 'c-9', type: 'group', title: 'Secrets' } }).forward).toEqual({});
    expect('forward' in body()).toBe(false);
  });
});

describe('ce que le message cite', () => {
  const quoted = message({ id: 'm-0', content: 'On se voit où ?', createdAt: new Date('2026-12-20T08:00:00.000Z'), sender: { displayName: 'Koffi' } });
  const reply = (replyTo: unknown, live?: Message) => body({ replyToId: 'm-0', replyTo }, { quoted: live }).quote;
  const WITHHELD = { kind: 'message', withheld: true };

  test('un message ordinaire se cite avec son auteur, sa date et son texte', () => {
    expect(reply(quoted)).toEqual({ kind: 'message', author: 'Koffi', sentAt: '2026-12-20T08:00:00.000Z', text: 'On se voit où ?' });
    expect(reply(undefined, quoted)?.text).toBe('On se voit où ?');
  });

  test('un message cité servi sans sa date se cite sans date', () => {
    for (const createdAt of [undefined, null, '', 'hier']) expect(reply({ ...quoted, createdAt })).toEqual({ kind: 'message', author: 'Koffi', text: 'On se voit où ?' });
  });

  for (const [label, replyTo, live] of [
    ['une nature non déclarée', { ...quoted, effectFlags: undefined }, undefined],
    ['un message flouté', { ...quoted, isBlurred: true }, undefined],
    ['un message à vue unique', { ...quoted, effectFlags: MESSAGE_EFFECT_FLAGS.VIEW_ONCE }, undefined],
    ['un message supprimé', { ...quoted, deletedAt: new Date() }, undefined],
    ['un message dont une pièce est floutée', { ...quoted, attachments: [attachment('a', { isBlurred: true })] }, undefined],
    ['un message dont une pièce est floutée, dite par ses seuls effets', { ...quoted, attachments: [attachment('a', { effectFlags: MESSAGE_EFFECT_FLAGS.BLURRED })] }, undefined],
    ['un message dont une pièce est chiffrée', { ...quoted, attachments: [attachment('a'), attachment('b', { isEncrypted: true })] }, undefined],
    ['un message que le fil sait supprimé', quoted, { ...quoted, deletedAt: new Date() }],
    ['un message que la citation dit flouté et pas le fil', { ...quoted, isBlurred: true }, quoted],
    ['un message que rien ne décrit', undefined, undefined],
  ] as readonly (readonly [string, unknown, Message | undefined])[]) {
    test(`${label} se retient, sans rien garder d’autre`, () => expect(reply(replyTo, live)).toEqual(WITHHELD));
  }

  test('une story ou une humeur ne gardent que leur auteur et leur emoji', () => {
    const story = { id: 's1', type: 'STORY', previewText: 'La mer', moodEmoji: null, authorName: 'Koffi' };
    expect(body({ storyReplyToId: 's1', postReplyTo: story }).quote).toEqual({ kind: 'story', author: 'Koffi' });
    expect(body({ storyReplyToId: 's1', postReplyTo: { ...story, moodEmoji: '😴', authorName: '' } }).quote).toEqual({ kind: 'mood', emoji: '😴' });
    expect(body({ storyReplyToId: 's1' }).quote).toEqual({ kind: 'story' });
  });

  test('sans citation, rien', () => expect('quote' in body()).toBe(false));
});

describe('ce que la feuille dit du message avant d’avoir lu un seul fichier (#26055)', () => {
  const translations = [{ targetLanguage: 'fr', translatedContent: 'Bonjour' }];

  test('l’extrait se lit dans la langue de la bulle, l’original à défaut', () => {
    const excerpts = [['fr'], ['en'], []].map((languages) => previewOf(source({ translations }, { languages })).excerpt);
    expect(excerpts).toEqual(['Bonjour', 'Hello', 'Hello']);
    expect(previewOf(source({ content: 'a'.repeat(5000) })).excerpt).toHaveLength(200);
  });

  test('sans texte, aucun extrait : son genre le dit', () => {
    expect(previewOf(source({ content: ' ', messageType: 'image', attachments: [attachment('p1')] }))).toEqual({ author: 'Awa', sentAt: '2026-12-20T08:30:00.000Z', messageType: 'image', excerpt: null, shape: 'photo', pieces: 1, categories: ['IMAGE'] });
  });

  const kinds: readonly (readonly [string, readonly string[], number])[] = [
    ['text', [], 0],
    ['photo', ['image/heic'], 1],
    ['video', ['video/mp4'], 1],
    ['voice', ['audio/webm'], 1],
    ['file', ['application/pdf'], 1],
    ['several', ['image/jpeg', 'application/pdf'], 2],
  ];
  for (const [shape, types, pieces] of kinds) {
    test(`${pieces} fichier(s) : ${shape}`, () => {
      const said = previewOf(source({ attachments: types.map((mimeType, index) => attachment(`p${index}`, { mimeType })) }));
      expect([said.shape, said.pieces]).toEqual([shape, pieces]);
    });
  }

  test('les dossiers où ses pièces iraient, une fois chacun', () => {
    const attachments = ['video/mp4', 'image/jpeg', 'image/png', 'application/pdf'].map((mimeType, index) => attachment(`p${index}`, { mimeType }));
    expect([previewOf(source({ attachments })).categories, previewOf(source()).categories]).toEqual([['VIDEO', 'IMAGE', 'DOCUMENT'], []]);
  });
});
