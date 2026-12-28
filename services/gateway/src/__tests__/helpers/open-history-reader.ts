/** Un membre vivant à qui l'historique est entièrement ouvert, tel que la garde `openedByHistory` le lit (#26215). */
export const OPEN_HISTORY_READER = {
  id: '6757aa00000000000000feed',
  joinedAt: new Date('2020-01-01T00:00:00.000Z'),
  historyVisibleFrom: null,
  shareLinkId: null,
  permissions: null,
  anonymousSession: null,
  role: 'member',
  user: { role: 'USER' },
} as const;

/** Les deux lectures de la garde, pour les doubles de Prisma qui ne portent pas sur elle. */
export const openHistoryPrisma = () => ({
  participant: { findFirst: async () => OPEN_HISTORY_READER },
  conversationShareLink: { findUnique: async () => null },
});
