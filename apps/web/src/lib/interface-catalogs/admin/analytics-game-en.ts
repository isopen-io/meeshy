import type { GameStatsTextKey } from './analytics-game-fr';

const f = {
  'admin.analytics.game.retention.title': 'Return of new sign-ups',
  'admin.analytics.game.retention.hint': 'Share of the accounts of a sign-up week still active 1, 7 and 30 days after signing up. “—”: no account of that week has had time to reach that day yet. “fewer than {min}”: too few accounts for a rate not to give someone away, so the cell is withheld. Accounts that objected to analytics or were deleted are not counted.',
  'admin.analytics.game.retention.suppressed': 'fewer than {min}',
  'admin.analytics.game.retention.column.week': 'Week of',
  'admin.analytics.game.retention.column.accounts': 'Sign-ups',
  'admin.analytics.game.retention.column.day1': 'After 1 day',
  'admin.analytics.game.retention.column.day7': 'After 7 days',
  'admin.analytics.game.retention.column.day30': 'After 30 days',
  'admin.analytics.game.retention.empty.title': 'No sign-up over the last {weeks} weeks',
  'admin.analytics.game.retention.empty.hint': 'Return is measured as soon as a week has a new sign-up.',
  'admin.analytics.game.daily.title': 'The Game, day by day',
  'admin.analytics.game.daily.hint': 'Offerings opened, Meeshes minted and spent, and sparks earned each day (UTC). Meeshes are counted in units. “Sparks per active player”: the day’s sparks divided by the players who earned some; “—” when nobody earned any.',
  'admin.analytics.game.daily.column.day': 'Day',
  'admin.analytics.game.daily.column.offerings': 'Offerings opened',
  'admin.analytics.game.daily.column.minted': 'Meeshes minted',
  'admin.analytics.game.daily.column.spent': 'Meeshes spent',
  'admin.analytics.game.daily.column.sparks': 'Sparks earned',
  'admin.analytics.game.daily.column.sparkEarners': 'Players who earned some',
  'admin.analytics.game.daily.column.sparksPerEarner': 'Sparks per active player',
  'admin.analytics.game.today.title': 'Today',
  'admin.analytics.game.today.hint': 'Players who keep their Flame going, and those who set the Game aside.',
  'admin.analytics.game.longFlames': 'Long Flames still alive',
  'admin.analytics.game.longFlames.caption': 'Lit for {days} days or more.',
  'admin.analytics.game.hidden': 'Accounts with the Game hidden',
  'admin.analytics.game.notificationsOff': 'Accounts without Game notifications',
  'admin.analytics.game.sampled': 'Capped reading: the figures are lower bounds.',
  'admin.analytics.game.noValue': 'no data',
} satisfies Readonly<Record<GameStatsTextKey, string>>;

export default f;
