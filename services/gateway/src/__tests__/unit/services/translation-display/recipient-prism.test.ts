/**
 * Ce qu'une notification a le droit de traduire (#26312) : l'original par défaut,
 * le réglage de la conversation avant celui du compte, puis les paires du serveur.
 */
import { describe, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { electForRecipient, resolveRecipientPrism } from '../../../../services/notifications/recipient-prism';

const READER = '507f1f77bcf86cd799439011';
const CONVERSATION = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const RULE = { source: 'es', target: 'fr', kind: 'message', engine: '*' } as const;
const SOURCE = { originalLanguage: 'es', translations: { fr: 'Bonjour', en: 'Hello' } };

type World = {
  readonly application?: unknown;
  readonly conversationDisplay?: string;
  readonly rules?: unknown;
  readonly failing?: boolean;
};

const prismaFor = (world: World): PrismaClient =>
  ({
    user: {
      findUnique: jest.fn(async () => ({
        systemLanguage: 'fr',
        regionalLanguage: 'en',
        customDestinationLanguage: null,
        deviceLocale: null,
      })),
    },
    userPreferences: {
      findUnique: jest.fn(async () => {
        if (world.failing) throw new Error('down');
        return world.application === undefined ? null : { application: world.application };
      }),
    },
    userConversationPreferences: {
      findUnique: jest.fn(async () =>
        world.conversationDisplay === undefined ? null : { translationDisplay: world.conversationDisplay }),
    },
    translationDisplayConfig: {
      findUnique: jest.fn(async () =>
        world.rules === undefined ? null : { rules: world.rules, updatedAt: new Date('2026-12-24T10:00:00.000Z') }),
    },
  }) as unknown as PrismaClient;

const served = async (world: World, kind: 'message' | 'transcript' = 'message') => {
  const prism = await resolveRecipientPrism(prismaFor(world), READER, CONVERSATION);
  return electForRecipient(SOURCE, prism, kind)?.text ?? 'ORIGINAL';
};

describe('resolveRecipientPrism', () => {
  it.each([
    ['rien de réglé', {}, 'ORIGINAL'],
    ['un compte ancien, autoTranslateEnabled vrai par défaut', { application: { autoTranslateEnabled: true } }, 'ORIGINAL'],
    ['le compte traduit', { application: { translationDisplay: 'translated' } }, 'Bonjour'],
    ['le compte traduit vers la langue de son interface', { application: { translationDisplay: 'translated', translationLanguage: 'en' } }, 'Hello'],
    ['la conversation garde l’original', { application: { translationDisplay: 'translated' }, conversationDisplay: 'original' }, 'ORIGINAL'],
    ['la conversation traduit, le compte non', { application: { translationDisplay: 'original' }, conversationDisplay: 'translated' }, 'Bonjour'],
    ['la conversation suit le compte', { application: { translationDisplay: 'translated' }, conversationDisplay: 'inherit' }, 'Bonjour'],
    ['le serveur a passé la paire', { rules: [RULE] }, 'Bonjour'],
    ['le serveur a passé la paire, le compte a dit non', { rules: [RULE], application: { translationDisplay: 'original' } }, 'ORIGINAL'],
    ['une liste de règles illisible', { rules: [{ source: 'es' }] }, 'ORIGINAL'],
    ['un réglage inconnu de ce serveur', { rules: [RULE], application: { translationDisplay: 'demain' } }, 'ORIGINAL'],
    ['un document illisible', { rules: [RULE], application: 'abîmé' }, 'ORIGINAL'],
    ['une base qui ne répond pas', { rules: [RULE], failing: true }, 'ORIGINAL'],
  ] as const)('%s', async (_name, world, expected) => {
    expect(await served(world)).toBe(expected);
  });

  it('une règle posée sur les messages ne traduit pas une transcription', async () => {
    expect(await served({ rules: [RULE] }, 'transcript')).toBe('ORIGINAL');
  });

  it('la langue de cadrage ne dépend d’aucun réglage', async () => {
    expect((await resolveRecipientPrism(prismaFor({}), READER, CONVERSATION)).lang).toBe('fr');
  });

  it('sans conversation, le réglage du compte décide seul', async () => {
    const prisma = prismaFor({ application: { translationDisplay: 'translated' } });
    expect((await resolveRecipientPrism(prisma, READER)).ordered).toEqual(['fr', 'en']);
    expect(prisma.userConversationPreferences.findUnique).not.toHaveBeenCalled();
  });
});
