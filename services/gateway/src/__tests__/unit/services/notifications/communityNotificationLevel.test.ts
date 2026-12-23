/**
 * #26132 — le niveau de notification d'une communauté est appliqué, pas seulement enregistré.
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  notificationLogger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })) },
}));

import {
  withoutCommunitySilence,
  type CommunityLevelDb,
} from '../../../../services/notifications/communityNotificationLevel';
import { filterMutedRecipients } from '../../../../services/notifications/mutedRecipients';

const CONVERSATION = '507f1f77bcf86cd799439011';
const COMMUNITY = '507f1f77bcf86cd799439012';

type Row = { readonly userId: string; readonly isMuted: boolean; readonly notificationLevel: string };

type PreferenceWhere = {
  readonly userId: { readonly in: readonly string[] };
  readonly communityId?: string;
  readonly OR: ReadonlyArray<{ readonly notificationLevel?: { readonly in: readonly string[] }; readonly isMuted?: boolean }>;
};

const world = (rows: readonly Row[], communityId: string | null = COMMUNITY) => {
  const findConversation = jest.fn(async () => ({ communityId }));
  const findPreferences = jest.fn(async ({ where }: { where: PreferenceWhere }) =>
    rows
      .map((row) => ({ ...row, communityId: COMMUNITY }))
      .filter((row) => where.userId.in.includes(row.userId))
      .filter((row) => where.communityId === undefined || row.communityId === where.communityId)
      .filter((row) => where.OR.some((branch) => branch.notificationLevel?.in.includes(row.notificationLevel) || (branch.isMuted === true && row.isMuted))));
  const prisma = {
    conversation: { findUnique: findConversation },
    userCommunityPreferences: { findMany: findPreferences },
    userConversationPreferences: { findMany: jest.fn(async () => []) },
  };
  return { prisma: prisma as unknown as CommunityLevelDb, findConversation, findPreferences, raw: prisma };
};

const ROWS: readonly Row[] = [
  { userId: 'tout', isMuted: false, notificationLevel: 'all' },
  { userId: 'mentions', isMuted: false, notificationLevel: 'mentions' },
  { userId: 'rien', isMuted: false, notificationLevel: 'none' },
  { userId: 'sourdine', isMuted: true, notificationLevel: 'all' },
];
const EVERYONE = ['tout', 'mentions', 'rien', 'sourdine', 'sans-reglage'];

describe('withoutCommunitySilence', () => {
  it('un message ordinaire ne va qu’à qui veut tout', async () => {
    const { prisma } = world(ROWS);
    expect(await withoutCommunitySilence(prisma, { conversationId: CONVERSATION, userIds: EVERYONE, kind: 'ambient' }))
      .toEqual(['tout', 'sans-reglage']);
  });

  it('une mention passe la sourdine et « mentions », jamais « rien »', async () => {
    const { prisma } = world(ROWS);
    expect(await withoutCommunitySilence(prisma, { conversationId: CONVERSATION, userIds: EVERYONE, kind: 'mention' }))
      .toEqual(['tout', 'mentions', 'sourdine', 'sans-reglage']);
  });

  it('le silence d’une communauté ne déborde pas sur une conversation qui n’en fait pas partie', async () => {
    for (const elsewhere of [null, '507f1f77bcf86cd799439099']) {
      const { prisma } = world(ROWS, elsewhere);
      expect(await withoutCommunitySilence(prisma, { conversationId: CONVERSATION, userIds: EVERYONE, kind: 'ambient' })).toEqual(EVERYONE);
    }
  });

  it('sans personne qui ait fait taire une communauté, la conversation n’est pas lue', async () => {
    const { prisma, findConversation } = world([ROWS[0]]);
    expect(await withoutCommunitySilence(prisma, { conversationId: CONVERSATION, userIds: EVERYONE, kind: 'ambient' })).toEqual(EVERYONE);
    expect(findConversation).not.toHaveBeenCalled();
  });

  it('la communauté déjà connue de l’appelant n’est pas relue', async () => {
    const { prisma, findConversation } = world(ROWS);
    expect(await withoutCommunitySilence(prisma, { conversationId: CONVERSATION, communityId: COMMUNITY, userIds: EVERYONE, kind: 'ambient' }))
      .toEqual(['tout', 'sans-reglage']);
    expect(findConversation).not.toHaveBeenCalled();
  });

  it('une préférence illisible laisse tout le monde notifié', async () => {
    const { prisma, findPreferences } = world(ROWS);
    findPreferences.mockRejectedValueOnce(new Error('mongo'));
    expect(await withoutCommunitySilence(prisma, { conversationId: CONVERSATION, userIds: EVERYONE, kind: 'ambient' })).toEqual(EVERYONE);
  });
});

describe('filterMutedRecipients', () => {
  it('écarte aussi qui a fait taire la communauté : réponses, réactions, arrivées et départs', async () => {
    const { raw } = world(ROWS);
    expect(await filterMutedRecipients(raw as never, CONVERSATION, EVERYONE)).toEqual(['tout', 'sans-reglage']);
  });
});
