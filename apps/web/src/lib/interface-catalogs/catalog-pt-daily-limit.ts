import type { DailyLimitCatalogSlice } from './catalog-fr-daily-limit';

/** La limite du jour d'un geste (#9670) — voir `catalog-fr-daily-limit.ts`. */
const ptDailyLimit = {
  'post.daily_limit.comment': 'Limite de comentários atingido — suas faíscas não mudam. Retoma às {time}.',
  'post.daily_limit.reaction': 'Limite de reações atingido — suas faíscas não mudam. Retoma às {time}.',
  'post.daily_limit.comment.untimed': 'Limite de comentários de hoje atingido — suas faíscas não mudam.',
  'post.daily_limit.reaction.untimed': 'Limite de reações de hoje atingido — suas faíscas não mudam.',
} satisfies DailyLimitCatalogSlice;

export default ptDailyLimit;
