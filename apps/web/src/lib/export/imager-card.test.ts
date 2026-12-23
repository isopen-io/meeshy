import { describe, expect, test } from 'bun:test';

import { imagerSections } from './imager-facets';
import { BACKDROP_VISUAL, LINK_VISUAL, UNTOUCHED, backgroundVisualOf, imagerCardOf, imagerFactsOf, imagerInputOf, type ImagerChoices } from './imager-card';
import { INITIAL_MESSAGE_CARD_FORMAT, type MessageCardFormat } from './message-card-format';
import type { MessageCardMediaItem, MessageCardSubject } from './message-card-subject';

const photo = (id: string, extra: Partial<MessageCardMediaItem> = {}): MessageCardMediaItem => ({
  id,
  card: { kind: 'image', width: 1200, height: 800 },
  url: `https://gate.meeshy.me/${id}.jpg`,
  mimeType: 'image/jpeg',
  posterUrl: null,
  ...extra,
});

const subjectWith = (extra: Partial<MessageCardSubject> = {}, text = 'Regarde ça'): MessageCardSubject => ({
  quoted: null,
  reply: { author: 'Awa', handle: 'awa', text },
  sentAt: new Date('2026-12-20T10:00:00Z'),
  quotedAt: null,
  media: [],
  ...extra,
});

const cardOf = (subject: MessageCardSubject, choices: Partial<ImagerChoices> = {}, format: Partial<MessageCardFormat> = {}, sources = { linkImage: false, backdrop: false }) =>
  imagerCardOf({ subject, choices: { ...UNTOUCHED, ...choices }, format: { ...INITIAL_MESSAGE_CARD_FORMAT, ...format }, ...sources });

const factsOf = (card: ReturnType<typeof cardOf>, format: Partial<MessageCardFormat> = {}) =>
  imagerFactsOf({ card, format: { ...INITIAL_MESSAGE_CARD_FORMAT, ...format }, title: null, composes: false, languages: 1, moving: false, scrolls: false });

const inputOf = (card: ReturnType<typeof cardOf>, extra: Partial<Parameters<typeof imagerInputOf>[0]> = {}) =>
  imagerInputOf({ card, format: INITIAL_MESSAGE_CARD_FORMAT, framings: {}, preview: null, backdrop: null, handle: 'grace', conversationTitle: null, anonymousLabel: 'Anonyme', formatDate: () => '', ...extra });

const QUOTED = { author: 'Bob', handle: 'bob', text: 'Tu as vu ?' };

describe('exporter en tout ou partie', () => {
  test('chaque élément présent se masque, et la carte ne le peint plus', () => {
    const subject = subjectWith({ quoted: QUOTED, media: [photo('a')] });
    expect(cardOf(subject).present).toEqual(['quote', 'text', 'media']);
    const alone = cardOf(subject, { hidden: ['quote', 'text'] }).subject;
    expect([alone.quoted, alone.reply.text, alone.media.length]).toEqual([null, '', 1]);
    expect(cardOf(subject, { hidden: ['media'] }).subject.media).toEqual([]);
  });

  test('masquer les médias retire la section « Médias » entière', () => {
    const subject = subjectWith({ media: [photo('a'), photo('b')] });
    const sections = (hidden: ImagerChoices['hidden']) => imagerSections(factsOf(cardOf(subject, { hidden }))).map((offer) => offer.section);
    expect(sections([])).toContain('media');
    expect(sections(['media'])).not.toContain('media');
  });

  test('le dernier élément du corps ne se masque pas', () => {
    expect(cardOf(subjectWith(), { hidden: ['text'] }).subject.reply.text).toBe('Regarde ça');
  });
});

describe('garder ou retirer un visuel', () => {
  const three = subjectWith({ media: [photo('a'), photo('b'), photo('c')] });

  test('un visuel retiré quitte la carte, reste proposé, et ne recadre pas son voisin', () => {
    const framings = { b: { zoom: 2, focusX: 0.4, focusY: 0.5 } };
    const card = cardOf(three, { pick: { excluded: ['a'], featured: null }, framings });
    expect(card.subject.media.map((item) => item.id)).toEqual(['b', 'c']);
    expect(card.visuals).toEqual([
      { id: 'a', kept: false },
      { id: 'b', kept: true },
      { id: 'c', kept: true },
    ]);
    expect(inputOf(card, { framings }).framings).toEqual({ 0: framings.b });
  });

  test('un seul gardé : plus d’agencement, mais « Choix » reste pour les remettre', () => {
    const facts = factsOf(cardOf(three, { pick: { excluded: ['a', 'b'], featured: null } }));
    expect([facts.visuals, facts.withdrawn]).toEqual([1, 2]);
    expect(imagerSections(facts).find((offer) => offer.section === 'media')?.facets).toEqual(['mediaPlace', 'pick', 'framing']);
  });

  test('en fond, un seul se montre : celui qu’on a choisi', () => {
    const card = cardOf(three, { pick: { excluded: [], featured: 'c' } }, { mediaLayout: 'backdrop' });
    expect([card.exclusive, card.featured, card.framable]).toEqual([true, 'c', ['c']]);
    expect(backgroundVisualOf(card, { mediaLayout: 'backdrop' })).toBe('c');
  });

  test('le média de tête d’un commentaire se cadre, sans compter parmi les visuels de la réponse', () => {
    const card = cardOf(subjectWith({ media: [photo('post', { hero: true })] }));
    expect(card.framable).toEqual(['post']);
    expect(imagerSections(factsOf(card)).find((offer) => offer.section === 'media')?.facets).toEqual(['framing']);
  });

  test('un sticker s’inscrit en entier : il ne se cadre pas', () => {
    const sticker = photo('s', { card: { kind: 'image', width: 256, height: 256, mimeType: 'image/webp', sticker: true } });
    expect(cardOf(subjectWith({ media: [sticker] })).framable).toEqual([]);
  });
});

describe('un lien s’image', () => {
  const linked = subjectWith({}, 'À lire : https://www.lemonde.fr/idees/ ce soir');

  test('peint à part, il quitte le texte ; masqué aussi ; laissé dans le texte, il y reste', () => {
    expect(cardOf(linked).present).toEqual(['text', 'link']);
    expect(cardOf(linked).subject.reply.text).toBe('À lire : ce soir');
    expect(inputOf(cardOf(linked)).webLink).toMatchObject({ form: 'card', place: 'below', host: 'lemonde.fr', address: 'lemonde.fr/idees', image: null });
    const hidden = cardOf(linked, { hidden: ['link'] });
    expect([hidden.subject.reply.text, hidden.link]).toEqual(['À lire : ce soir', null]);
    const inText = cardOf(linked, {}, { linkForm: 'text' });
    expect(inText.subject.reply.text).toBe('À lire : https://www.lemonde.fr/idees/ ce soir');
    expect(inputOf(inText).webLink).toBeNull();
  });

  test('une adresse seule n’a pas de texte à masquer', () => {
    expect(cardOf(subjectWith({}, 'https://meeshy.me/post/64b0')).present).toEqual(['link']);
  });

  test('la bannière et le fond attendent l’image d’aperçu, et se cadrent alors comme un visuel', () => {
    expect(cardOf(linked, {}, { linkForm: 'banner' }).link?.form).toBe('card');
    const banner = cardOf(linked, {}, { linkForm: 'banner' }, { linkImage: true, backdrop: false });
    expect([banner.link?.form, banner.slots, banner.framable]).toEqual(['banner', [LINK_VISUAL], [LINK_VISUAL]]);
    const chosen = cardOf(linked, {}, { linkForm: 'backdrop' }, { linkImage: true, backdrop: true });
    expect([chosen.link?.form, chosen.link?.forms.includes('backdrop'), chosen.slots, chosen.framable]).toEqual(['card', false, [BACKDROP_VISUAL, LINK_VISUAL], [BACKDROP_VISUAL]]);
  });

  test('dans le fil d’un commentaire, le lien est celui de la ligne visée', () => {
    const thread = [
      { author: 'Bob', handle: null, text: 'Voir https://ailleurs.fr', level: 0, isReply: false },
      { author: 'Awa', handle: 'awa', text: 'https://lemonde.fr', level: 1, isReply: true },
    ];
    const card = cardOf(subjectWith({ reply: { author: 'Fil', handle: null, text: 'Bob : …\nAwa : …', thread } }));
    expect(card.link?.host).toBe('lemonde.fr');
    const input = inputOf(card);
    expect(input.reply.thread?.map((line) => line.text)).toEqual(['Bob : Voir https://ailleurs.fr', 'Awa']);
    expect(cardOf(card.subject, {}).present).toEqual(['text']);
  });
});
