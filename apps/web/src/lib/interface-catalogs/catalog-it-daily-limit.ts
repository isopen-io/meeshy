import type { DailyLimitCatalogSlice } from './catalog-fr-daily-limit';

/** La limite du jour d'un geste (#9670) — voir `catalog-fr-daily-limit.ts`. */
const itDailyLimit = {
  'post.daily_limit.comment': 'Limite di commenti raggiunto — le tue scintille restano intatte. Si riprende alle {time}.',
  'post.daily_limit.reaction': 'Limite di reazioni raggiunto — le tue scintille restano intatte. Si riprende alle {time}.',
  'post.daily_limit.comment.untimed': 'Limite di commenti di oggi raggiunto — le tue scintille restano intatte.',
  'post.daily_limit.reaction.untimed': 'Limite di reazioni di oggi raggiunto — le tue scintille restano intatte.',
} satisfies DailyLimitCatalogSlice;

export default itDailyLimit;
