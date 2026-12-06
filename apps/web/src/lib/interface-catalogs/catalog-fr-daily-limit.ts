/**
 * LA LIMITE DU JOUR D'UN GESTE (#9670) — tranche du catalogue : la phrase d'un
 * refus `DAILY_COMMENT_LIMIT` / `DAILY_REACTION_LIMIT`, avec ou sans l'heure de
 * reprise. Mêmes clés et mêmes textes qu'iOS (`Localizable.xcstrings`,
 * `post.daily_limit.*`) et Android (`post_daily_limit_*`). Chaque langue la
 * RÉPAND dans son catalogue.
 */
const frDailyLimit = {
  'post.daily_limit.comment': 'Limite de commentaires atteinte — vos étincelles ne bougent pas. Reprise à {time}.',
  'post.daily_limit.reaction': 'Limite de réactions atteinte — vos étincelles ne bougent pas. Reprise à {time}.',
  'post.daily_limit.comment.untimed': 'Limite de commentaires du jour atteinte — vos étincelles ne bougent pas.',
  'post.daily_limit.reaction.untimed': 'Limite de réactions du jour atteinte — vos étincelles ne bougent pas.',
} as const;

export type DailyLimitCatalogSlice = Readonly<Record<keyof typeof frDailyLimit, string>>;

export default frDailyLimit;
