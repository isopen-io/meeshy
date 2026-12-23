/** #26042 — les phrases prêtes du Bring et l'indicateur du message de conversation : un identifiant, une table. */
import { describe, expect, it } from 'vitest';
import {
  BRING_MESSAGES,
  BRING_STOP_REPLIES,
  bringPushDataSchema,
  bringRingEventSchema,
  bringSendBodySchema,
  bringSentSchema,
  bringStopBodySchema,
} from '../types/bring';
import { bringMarkOf, bringMessageClientId, bringMessageMetadata, parseBringMessage, withoutBringMark } from '../utils/bring-message';
import { bringMessagePhrase, bringReplyPhrase, writtenBringPhrase } from '../utils/bring-phrases';
import { NOTIFICATION_LANGUAGES, notificationString } from '../utils/notification-strings';
import { CLIENT_MESSAGE_ID_REGEX } from '../utils/client-message-id';

const BRING = '0123456789abcdef01234567';
const at = '2026-12-23T10:00:00.000Z';

describe('#26042 — les identifiants et leurs phrases', () => {
  it('sont ceux du contrat', () => {
    expect(BRING_MESSAGES).toEqual(['call_me', 'need_help', 'where_are_you']);
    expect(BRING_STOP_REPLIES).toEqual(['ok', 'available', 'coming', 'operational', 'yo_bro', 'yo_sis', 'yep', 'call_you_back', 'five_minutes', 'not_now', 'call_me', 'where_are_you']);
  });

  it('se lisent en français comme le porteur les a écrites', () => {
    expect(BRING_MESSAGES.map((id) => bringMessagePhrase('fr', id))).toEqual(['Rappelle-moi', 'J’ai besoin d’aide', 'Où es-tu ?']);
    expect(BRING_STOP_REPLIES.map((id) => bringReplyPhrase('fr', id))).toEqual([
      'Je vais bien', 'Je suis disponible', 'J’arrive', 'Je suis OP', 'Yo Bro', 'Yo Sis', 'Yep',
      'Je te rappelle', 'Donne-moi 5 minutes', 'Pas maintenant', 'Appelle-moi', 'Où es-tu ?',
    ]);
  });

  it.each(NOTIFICATION_LANGUAGES.map((l) => [l]))('existent toutes en %s, distinctes dans leur liste, et trois ne se traduisent pas', (language) => {
    const messages = BRING_MESSAGES.map((id) => bringMessagePhrase(language, id));
    const replies = BRING_STOP_REPLIES.map((id) => bringReplyPhrase(language, id));
    expect([new Set(messages).size, new Set(replies).size]).toEqual([3, 12]);
    expect(bringReplyPhrase(language, 'where_are_you')).toBe(bringMessagePhrase(language, 'where_are_you'));
    [...messages, ...replies].forEach((phrase) => expect(phrase.length).toBeGreaterThan(0));
    expect(replies.slice(4, 7)).toEqual(['Yo Bro', 'Yo Sis', 'Yep']);
    expect(replies[0]).toBe(notificationString(language, 'check.actionFine'));
  });

  it('une phrase s’écrit dans la langue de son auteur, les sept autres prêtes sous leurs codes de stockage', () => {
    const phrase = writtenBringPhrase('fr', (l) => bringMessagePhrase(l, 'need_help'));
    expect(phrase).toMatchObject({ content: 'J’ai besoin d’aide', language: 'fr' });
    expect(Object.keys(phrase.translations).sort()).toEqual(['ar', 'de', 'en', 'es', 'it', 'pt', 'zh']);
    expect(phrase.translations.en).toBe('I need help');
  });

  it('un auteur dont la langue n’est pas dans la table : la langue annoncée est celle du texte écrit', () => {
    const phrase = writtenBringPhrase('ja', (l) => bringMessagePhrase(l, 'need_help'));
    expect(phrase.language).not.toBe('ja');
    expect(phrase.translations).not.toHaveProperty(phrase.language);
    expect(phrase.content).toBe(bringMessagePhrase(phrase.language, 'need_help'));
  });
});

describe('#26042 — un corps ne refuse jamais le geste', () => {
  it.each([[undefined], [null], ['need_help'], [[]], [3], [{}], [{ message: 'dance' }], [{ message: null }], [{ message: ['need_help'] }]])('%j se lit sans phrase', (body) => {
    expect(bringSendBodySchema.parse(body).message).toBeUndefined();
    expect(bringStopBodySchema.parse(body).reply).toBeUndefined();
  });

  it('un identifiant connu est retenu', () => {
    BRING_MESSAGES.forEach((message) => expect(bringSendBodySchema.parse({ message })).toEqual({ message }));
    BRING_STOP_REPLIES.forEach((reply) => expect(bringStopBodySchema.parse({ reply })).toEqual({ reply }));
  });

  it('la sonnerie se lit avec, sans, ou avec un message inconnu', () => {
    const ring = { bringId: BRING, fromUserId: 'f', toUserId: 'u', sentAt: at, expiresAt: at };
    const sent = { bringId: BRING, toUserId: 'u', sentAt: at, expiresAt: at, perDay: 3, remainingToday: 2 };
    const push = { type: 'bring', bringId: BRING, fromUserId: 'f', fromName: '', fromAvatar: '', sentAt: at, expiresAt: at, title: 't', body: 'b', stopLabel: 's' };
    ([[bringRingEventSchema, ring], [bringSentSchema, sent], [bringPushDataSchema, push]] as const).forEach(([schema, charge]) => {
      expect(schema.parse(charge)).toEqual(charge);
      expect(schema.parse({ ...charge, message: 'call_me' })).toEqual({ ...charge, message: 'call_me' });
      expect(schema.parse({ ...charge, message: 'dance' }).message).toBeUndefined();
    });
  });
});

describe('#26042 — l’indicateur du message de conversation', () => {
  it('se relit tel qu’il s’écrit, dans les deux sens', () => {
    const sent = bringMessageMetadata({ bringId: BRING, direction: 'sent', phrase: 'need_help' });
    const reply = bringMessageMetadata({ bringId: BRING, direction: 'reply', phrase: 'yo_bro' });
    expect(sent).toEqual({ kind: 'bring', bringId: BRING, direction: 'sent', phrase: 'need_help' });
    expect(parseBringMessage(sent)).toEqual(sent);
    expect(parseBringMessage(reply)).toEqual(reply);
  });

  it.each([
    [null], ['bring'], [[]], [{}], [{ kind: 'call-reaction' }],
    [{ kind: 'bring', bringId: 'x', direction: 'sent', phrase: 'need_help' }],
    [{ kind: 'bring', bringId: BRING, direction: 'other', phrase: 'yep' }],
  ])('%j n’en est pas un', (metadata) => {
    expect(parseBringMessage(metadata)).toBeNull();
  });

  it.each([['sent', undefined], ['reply', undefined], ['sent', 'yep'], ['reply', 'need_help'], ['reply', 'futur'], ['sent', 3]])('%s, phrase %j : l’indicateur tient, sans phrase', (direction, phrase) => {
    const metadata = { kind: 'bring', bringId: BRING, direction, ...(phrase === undefined ? {} : { phrase }) };
    expect(parseBringMessage(metadata)).toEqual({ kind: 'bring', bringId: BRING, direction });
    expect(bringMarkOf(metadata)).toEqual({ bringId: BRING, direction });
  });

  it('se retire sans toucher au reste, et laisse les autres métadonnées telles quelles', () => {
    const marked = { ...bringMessageMetadata({ bringId: BRING, direction: 'reply', phrase: 'ok' }), trackingLinks: [] };
    expect(withoutBringMark(marked)).toEqual({ trackingLinks: [] });
    const other = { kind: 'call-reaction', callId: 'c' };
    expect(withoutBringMark(other)).toBe(other);
    expect(withoutBringMark(null)).toBeNull();
  });

  it('sa clé d’unicité sépare les sens et sort de l’espace des clients', () => {
    const [sent, reply] = [bringMessageClientId({ bringId: BRING, direction: 'sent' }), bringMessageClientId({ bringId: BRING, direction: 'reply' })];
    expect(sent).not.toBe(reply);
    expect(CLIENT_MESSAGE_ID_REGEX.test(sent)).toBe(false);
  });
});

describe('#26042 — l’indicateur hissé', () => {
  it('ne garde que bringId, direction et phrase, et se tait pour tout autre message', () => {
    expect(bringMarkOf({ kind: 'bring', bringId: BRING, direction: 'reply', phrase: 'yep', trackingLinks: [] })).toEqual({ bringId: BRING, direction: 'reply', phrase: 'yep' });
    expect(bringMarkOf({ kind: 'call' })).toBeNull();
  });
});
