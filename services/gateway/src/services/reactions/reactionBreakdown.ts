type EmojiRows<T> = { readonly emoji: string; readonly rows: readonly T[] };
type EmojiGroup = { readonly emoji: string; readonly _count: { readonly emoji: number }; readonly _min: { readonly createdAt: Date | null } };

/** Les lignes regroupées par emoji, dans l'ordre où chaque emoji paraît. */
export const rowsByEmoji = <T extends { readonly emoji: string }>(rows: readonly T[]): readonly EmojiRows<T>[] =>
  [...new Set(rows.map(({ emoji }) => emoji))].map((emoji) => ({ emoji, rows: rows.filter((row) => row.emoji === emoji) }));

/** Ce qu'un `groupBy` de réactions demande : la base compte, aucune ligne ne remonte. */
export const EMOJI_TOTALS = { by: ['emoji' as const], _count: { emoji: true as const }, _min: { createdAt: true as const } };

/**
 * Les totaux d'un tel `groupBy`, dans l'ordre où chaque emoji est paru. Le tri se
 * fait ici : sur MongoDB, `orderBy: { _min }` ne range pas les groupes de Prisma.
 */
export const totalsInOrder = (groups: readonly EmojiGroup[]): readonly { readonly emoji: string; readonly count: number }[] =>
  [...groups]
    .sort((a, b) => (a._min.createdAt?.getTime() ?? 0) - (b._min.createdAt?.getTime() ?? 0))
    .map(({ emoji, _count }) => ({ emoji, count: _count.emoji }));
