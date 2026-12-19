import type { DailyLimitCatalogSlice } from './catalog-fr-daily-limit';

/** La limite du jour d'un geste (#9670) — voir `catalog-fr-daily-limit.ts`. */
const enDailyLimit = {
  'post.daily_limit.comment': 'Comment limit reached — your sparks are untouched. Resumes at {time}.',
  'post.daily_limit.reaction': 'Reaction limit reached — your sparks are untouched. Resumes at {time}.',
  'post.daily_limit.comment.untimed': 'Today’s comment limit reached — your sparks are untouched.',
  'post.daily_limit.reaction.untimed': 'Today’s reaction limit reached — your sparks are untouched.',
} satisfies DailyLimitCatalogSlice;

export default enDailyLimit;
