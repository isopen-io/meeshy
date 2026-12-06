import type { DailyLimitCatalogSlice } from './catalog-fr-daily-limit';

/** La limite du jour d'un geste (#9670) — voir `catalog-fr-daily-limit.ts`. */
const deDailyLimit = {
  'post.daily_limit.comment': 'Kommentarlimit erreicht – deine Funken bleiben unberührt. Weiter ab {time}.',
  'post.daily_limit.reaction': 'Reaktionslimit erreicht – deine Funken bleiben unberührt. Weiter ab {time}.',
  'post.daily_limit.comment.untimed': 'Tageslimit für Kommentare erreicht – deine Funken bleiben unberührt.',
  'post.daily_limit.reaction.untimed': 'Tageslimit für Reaktionen erreicht – deine Funken bleiben unberührt.',
} satisfies DailyLimitCatalogSlice;

export default deDailyLimit;
