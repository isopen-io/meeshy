/**
 * #26453 — ce qu'un éventail doit savoir de ses destinataires se lit EN LOT.
 *
 * Mesuré : pour un message à 300 membres, la langue, le réglage de traduction et
 * les préférences de notification coûtaient quatre lectures PAR destinataire. La
 * réponse, elle, ne doit pas changer d'un mot : chaque prisme du lot est comparé
 * à celui que la forme unitaire rend sur la même base.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { NOTIFICATION_PREFERENCE_DEFAULTS } from '@meeshy/shared/types/preferences';
import { resolveRecipientPrism } from '../../../../services/notifications/recipient-prism';
import { loadRecipientContexts } from '../../../../services/notifications/recipientContexts';

const CONVERSATION = 'c'.repeat(24);
const id = (n: number) => String(n).padStart(24, '0');

type Where = { id?: any; userId?: any; userId_conversationId?: { userId: string }; conversationId?: string };
const keyOf = (where: Where) => where.id ?? where.userId ?? where.userId_conversationId?.userId;

/** Une table qui répond aux DEUX formes de lecture depuis les mêmes lignes. */
function table<Row extends object>(key: 'id' | 'userId', rows: readonly Row[]) {
  const of = (value: string) => rows.find((row) => (row as any)[key] === value) ?? null;
  return {
    findUnique: jest.fn(async ({ where }: { where: Where }) => of(keyOf(where))),
    findMany: jest.fn(async ({ where }: { where: Where }) => keyOf(where).in.map(of).filter(Boolean)),
  };
}

const user = (n: number, languages: object) => ({ id: id(n), systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null, ...languages });

function world() {
  return {
    user: table('id', [
      user(1, {}),
      user(2, { systemLanguage: 'en', regionalLanguage: 'es' }),
      user(3, { systemLanguage: 'de', deviceLocale: 'it-IT' }),
      user(4, { systemLanguage: 'pt' }),
      user(6, { systemLanguage: 'it' }),
    ]),
    userPreferences: table('userId', [
      { userId: id(2), application: { translationDisplay: 'translated' }, notification: { soundEnabled: false } },
      { userId: id(3), application: { translationDisplay: 'translated', translationLanguage: 'es' }, notification: null },
      { userId: id(4), application: 'illisible', notification: { pushEnabled: false } },
    ]),
    userConversationPreferences: table('userId', [
      { userId: id(1), conversationId: CONVERSATION, translationDisplay: 'translated' },
      { userId: id(3), conversationId: CONVERSATION, translationDisplay: 'original' },
    ]),
    // Les paires que le serveur traduit d'office : le 6, qui n'a rien réglé, en relève.
    translationDisplayConfig: { findUnique: async () => ({ rules: [{ source: 'es', target: 'it', kind: 'message', engine: '*' }], updatedAt: new Date(0) }) },
  };
}

describe('loadRecipientContexts', () => {
  // Le 5 n'a aucune ligne : compte supprimé entre l'audience et l'éventail.
  const everyone = [1, 2, 3, 4, 5, 6].map(id);

  it('rend à chacun le prisme de la lecture unitaire', async () => {
    const prisma = world() as any;

    const contexts = await loadRecipientContexts(prisma, everyone, CONVERSATION);

    for (const reader of everyone) {
      expect(contexts.get(reader)?.prism).toEqual(await resolveRecipientPrism(prisma, reader, CONVERSATION));
    }
    expect(contexts.get(id(2))?.prism.ordered).toContain('es');
    expect(contexts.get(id(6))?.prism.rules).toHaveLength(1);
  });

  it('rend les préférences de notification fusionnées aux défauts', async () => {
    const contexts = await loadRecipientContexts(world() as any, everyone, CONVERSATION);

    expect(contexts.get(id(1))?.preferences).toEqual(NOTIFICATION_PREFERENCE_DEFAULTS);
    expect(contexts.get(id(2))?.preferences).toEqual({ ...NOTIFICATION_PREFERENCE_DEFAULTS, soundEnabled: false });
  });

  it('coûte trois lectures, pour un destinataire comme pour tous', async () => {
    const reads = async (recipients: readonly string[]) => {
      const { translationDisplayConfig, ...tables } = world();
      await loadRecipientContexts({ ...tables, translationDisplayConfig } as any, recipients, CONVERSATION);
      return Object.values(tables).reduce((sum, model) => sum + model.findMany.mock.calls.length + model.findUnique.mock.calls.length, 0);
    };

    expect(await reads([id(1)])).toBe(3);
    expect(await reads(everyone)).toBe(3);
  });

  it('une lecture en panne rend une carte vide : chacun relira pour lui-même', async () => {
    const prisma = world();
    prisma.userPreferences.findMany.mockRejectedValue(new Error('db down') as never);

    expect((await loadRecipientContexts(prisma as any, everyone, CONVERSATION)).size).toBe(0);
  });
});
