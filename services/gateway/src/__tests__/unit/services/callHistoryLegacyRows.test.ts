/**
 * Le journal des appels liste les appels, y compris les anciens (#8294).
 *
 * `CallSession.hiddenForUserIds` est né avec #8066 SANS défaut : toute session
 * créée avant (et jusqu'à ce correctif) n'en porte PAS la clé. Or, sur MongoDB,
 * Prisma double chaque filtre de liste NIÉ d'une exigence de présence du champ
 * (mesuré contre `mongo:8` : `NOT: { has }`, `NOT: { hasSome }`,
 * `NOT: { equals }`, `NOT: { OR/AND … }` excluent tous le document sans clé ;
 * `isSet` n'existe pas sur une liste scalaire, et `equals: null` ne rend rien).
 * Le journal filtrait `NOT: { hiddenForUserIds: { has } }` : il était VIDE.
 *
 * Le monde partagé (`helpers/call-journal-world.ts`) évalue les `where` avec ces
 * sémantiques mesurées — et refuse toute forme qu'il ne sait pas évaluer, pour
 * qu'un témoin vert ne soit jamais un filtre ignoré.
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({ resolveForTargets: jest.fn<any>().mockResolvedValue(new Map()) }),
}));

import { clearCallHistory, listCallHistory } from '../../../services/calls/callHistoryList';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { callJournalWorld } from '../../helpers/call-journal-world';

const READER = '507f1f77bcf86cd799439022';
const OTHER = '507f1f77bcf86cd799439033';
const CONVERSATION = '507f1f77bcf86cd799439044';

type Row = {
  id: string;
  conversationId: string;
  status: string;
  initiatorId: string;
  startedAt: Date;
  hiddenForUserIds?: string[];
  isVideo?: boolean | null;
};

const worldOf = (rows: readonly Row[]) =>
  callJournalWorld(
    rows.map((row) => ({ ...row, metadata: null, conversation: { type: 'direct', title: null, avatar: null, participants: [{ id: 'p-reader', userId: READER }] } }))
  );

const recent = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000);

const call = (id: string, extra: Partial<Row> = {}): Row => ({
  id,
  conversationId: CONVERSATION,
  status: 'ended',
  initiatorId: READER,
  startedAt: recent(Number.parseInt(id.slice(-2), 10)),
  ...extra,
});

const journalOf = async (prisma: PrismaClient, type?: 'audio' | 'video') =>
  (
    await listCallHistory(prisma, READER, { limit: 30, filter: 'all', type, viewer: { userId: READER, role: 'USER' } as any })
  ).items.map((i) => i.callId);

describe('le journal des appels et les sessions sans hiddenForUserIds (#8294)', () => {
  it('liste un appel dont la session ne porte pas la clé hiddenForUserIds', async () => {
    const { prisma } = worldOf([call('c01')]);
    expect(await journalOf(prisma)).toEqual(['c01']);
  });

  it('liste les appels anciens et récents, et tait seulement ceux que le lecteur a effacés', async () => {
    const { prisma } = worldOf([
      call('c01'),
      call('c02', { hiddenForUserIds: [] }),
      call('c03', { hiddenForUserIds: [READER] }),
      call('c04', { hiddenForUserIds: [OTHER] }),
    ]);
    expect(await journalOf(prisma)).toEqual(['c01', 'c02', 'c04']);
  });

  it('« tout effacer » efface aussi les appels sans la clé, une seule fois chacun', async () => {
    const { prisma, sessions } = worldOf([
      call('c01'),
      call('c02', { hiddenForUserIds: [READER] }),
      call('c03', { hiddenForUserIds: [OTHER] }),
    ]);
    expect(await clearCallHistory(prisma, READER)).toBe(2);
    expect(sessions.map((session) => session.hiddenForUserIds)).toEqual([[READER], [READER], [OTHER, READER]]);
    expect(await journalOf(prisma)).toEqual([]);
  });

  it('le filtre « audio » garde les appels antérieurs à isVideo, jamais les vidéos', async () => {
    const { prisma } = worldOf([
      call('c01'),
      call('c02', { isVideo: null }),
      call('c03', { isVideo: false, hiddenForUserIds: [] }),
      call('c04', { isVideo: true, hiddenForUserIds: [] }),
    ]);
    expect(await journalOf(prisma, 'audio')).toEqual(['c01', 'c02', 'c03']);
    expect(await journalOf(prisma, 'video')).toEqual(['c04']);
  });
});
