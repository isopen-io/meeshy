import type { DailyLimitCatalogSlice } from './catalog-fr-daily-limit';

/** La limite du jour d'un geste (#9670) — voir `catalog-fr-daily-limit.ts`. */
const arDailyLimit = {
  'post.daily_limit.comment': 'بلغتَ حدّ التعليقات — شراراتك لا تتغيّر. يُستأنف عند الساعة {time}.',
  'post.daily_limit.reaction': 'بلغتَ حدّ التفاعلات — شراراتك لا تتغيّر. يُستأنف عند الساعة {time}.',
  'post.daily_limit.comment.untimed': 'بلغتَ حدّ التعليقات لهذا اليوم — شراراتك لا تتغيّر.',
  'post.daily_limit.reaction.untimed': 'بلغتَ حدّ التفاعلات لهذا اليوم — شراراتك لا تتغيّر.',
} satisfies DailyLimitCatalogSlice;

export default arDailyLimit;
