import type { DailyLimitCatalogSlice } from './catalog-fr-daily-limit';

/** La limite du jour d'un geste (#9670) — voir `catalog-fr-daily-limit.ts`. */
const esDailyLimit = {
  'post.daily_limit.comment': 'Límite de comentarios alcanzado: tus chispas no se tocan. Se reanuda a las {time}.',
  'post.daily_limit.reaction': 'Límite de reacciones alcanzado: tus chispas no se tocan. Se reanuda a las {time}.',
  'post.daily_limit.comment.untimed': 'Límite de comentarios de hoy alcanzado: tus chispas no se tocan.',
  'post.daily_limit.reaction.untimed': 'Límite de reacciones de hoy alcanzado: tus chispas no se tocan.',
} satisfies DailyLimitCatalogSlice;

export default esDailyLimit;
