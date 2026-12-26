/**
 * Les deux tables que la Gloire d'un succès touche, pour un double de Prisma qui ne parle pas du jeu.
 * Un succès ne se grave qu'une fois sa Gloire écrite : sans elles, plus aucun succès ne se graverait.
 */
export const gloryTables = () => ({
  achievementRarityStat: { findUnique: async () => null },
  gloryLedger: { create: async () => ({ id: 'glory-line' }) },
});
