/**
 * LA MISSION PERSONNELLE DU JOUR (#9539) — UNE mission par compte et par jour, À CÔTÉ des trois missions du
 * jour, avec sa PLAGE HORAIRE (trois heures, dans le fuseau du compte) annoncée par une notification au début
 * de la plage. Conception : `docs/product/jeu-meeshy-conception.html` § II.5 et IX.
 *
 * ## La plage (#21268)
 *
 * Trois heures, qui commencent à une heure pleine de l'un des trois créneaux, bornes comprises : le MATIN
 * (6 h à 9 h), le MIDI (11 h à 14 h), le SOIR (17 h à 20 h) — douze débuts possibles, une plage qui commence à
 * 20 h finit à 23 h.
 *
 * ## Réalisable AVANT d'être choisie (#21268)
 *
 * La plage se tire D'ABORD ; la mission ensuite, parmi les gabarits qui y TIENNENT. La capacité d'un gabarit
 * dans la plage est l'habitude QUOTIDIENNE du compte (`MissionProfile.habits`, × le `ratio` du gabarit)
 * multipliée par la part de son activité qui tombe dans les trois heures de la plage (`personalWindowShare` ;
 * sans histogramme lisible, 3 h sur 15 h de journée active). Un gabarit tient quand son plancher (`minTarget`)
 * ne dépasse pas cette capacité — un plancher de 1 tient toujours : un geste délibéré, que la notification
 * appelle, est à la portée de tout compte qui en a la capacité ; un gabarit SANS habitude mesurée ne tient
 * que s'il demande un seul geste. L'objectif tiré ne dépasse pas la capacité (jamais sous le plancher). Si
 * aucun gabarit ne tient, le plus facile du tirage (plus petit plancher, puis plus petite base) est servi à son
 * plancher. Sans profil (les clients, les vecteurs), rien n'est mesuré : le calibrage des missions du jour
 * s'applique tel quel.
 *
 * ## Ce qui la rend « à lui »
 *
 * - **ses usages réels** : un gabarit se tire d'autant plus volontiers que le compte fait déjà ce geste
 *   (les compteurs d'engagement, fournis par l'appelant) ;
 * - **ses langues** : une mission de langue (le Prisme) n'est proposée qu'à un compte qui en parle
 *   plusieurs ;
 * - **son niveau** : facile sous le 10, moyenne sous le 30, difficile ensuite — jamais d'Or ;
 * - **ses heures habituelles** : la plage se tire PARMI les heures où il écrit d'ordinaire.
 *
 * ## Ce qui ne sort JAMAIS
 *
 * L'histogramme des heures est une ENTRÉE de la loi, jamais une sortie : seule la plage tirée est servie, et
 * elle est tirée au hasard pondéré — deux jours de suite ne rendent pas la même heure. Conformité : « jamais
 * une heure d'activité » (partie IX).
 *
 * ## Déterminisme
 *
 * Mulberry32 sur `userId|jour|sel` (`day-prng.ts`) : les entrées identiques rendent la même mission et la même
 * plage, sur tous les sites. `nowMinute` est un PARAMÈTRE : tirée tard dans la journée, la mission ne retient
 * que des plages où il reste au moins une heure — sinon aucune mission aujourd'hui (`null`), jamais une
 * mission déjà manquée.
 */

import { pickIndex, seededRng } from './day-prng.js';
import {
  MISSION_TEMPLATES,
  drawnMissionOf,
  missionAvailableFor,
  type DrawnMission,
  type MissionDifficulty,
  type MissionProfile,
  type MissionSignal,
  type MissionTemplate,
} from './missions.js';

/** L'emplacement de la mission personnelle dans `DailyMission` : les trois premiers sont ceux du jour. */
export const PERSONAL_MISSION_SLOT = 3;

export const PERSONAL_WINDOW_MINUTES = 180;
/** Les trois créneaux où la plage peut commencer, à une heure pleine, bornes comprises (#21268). */
export const PERSONAL_WINDOW_SLOTS: readonly { readonly firstStartHour: number; readonly lastStartHour: number }[] = [
  { firstStartHour: 6, lastStartHour: 9 },
  { firstStartHour: 11, lastStartHour: 14 },
  { firstStartHour: 17, lastStartHour: 20 },
];
/** Les douze heures de début permises, dans l'ordre du jour. */
export const PERSONAL_WINDOW_START_HOURS: readonly number[] = PERSONAL_WINDOW_SLOTS.flatMap(({ firstStartHour, lastStartHour }) =>
  Array.from({ length: lastStartHour - firstStartHour + 1 }, (_, i) => firstStartHour + i),
);
/** Sans histogramme lisible, la part d'une journée active (15 h éveillées) que couvre une plage de 3 h. */
export const PERSONAL_DEFAULT_WINDOW_SHARE = 3 / 15;
const WINDOW_HOURS = PERSONAL_WINDOW_MINUTES / 60;
/** Une plage déjà entamée ne se retient que s'il en reste au moins une heure. */
const MIN_REMAINING_MINUTES = 60;
/** Sous ce nombre d'activités observées, l'histogramme ne dit rien : la courbe par défaut s'applique. */
const MIN_HABIT_SAMPLES = 8;

export const PERSONAL_ACTIVITIES = ['react', 'voice', 'chat', 'stickers', 'attachments', 'reply', 'comment', 'story', 'post', 'prism'] as const;
export type PersonalActivity = (typeof PERSONAL_ACTIVITIES)[number];

/** Les gabarits qu'une mission personnelle peut prendre, et l'activité que la notification nomme. */
const PERSONAL_POOL: readonly { readonly key: string; readonly tier: 'easy' | 'medium' | 'hard'; readonly activity: PersonalActivity }[] = [
  { key: 'react-messages', tier: 'easy', activity: 'react' },
  { key: 'send-voice', tier: 'easy', activity: 'voice' },
  { key: 'send-texts', tier: 'easy', activity: 'chat' },
  { key: 'use-stickers', tier: 'easy', activity: 'stickers' },
  { key: 'send-attachments', tier: 'easy', activity: 'attachments' },
  { key: 'reply-conversations', tier: 'medium', activity: 'reply' },
  { key: 'comment-text', tier: 'medium', activity: 'comment' },
  { key: 'publish-story', tier: 'medium', activity: 'story' },
  { key: 'publish-post', tier: 'medium', activity: 'post' },
  { key: 'prism-foreign-messages', tier: 'medium', activity: 'prism' },
  { key: 'prism-foreign-exchange', tier: 'hard', activity: 'prism' },
  { key: 'reply-conversations-wide', tier: 'hard', activity: 'reply' },
  { key: 'publish-posts', tier: 'hard', activity: 'post' },
  { key: 'voice-comments', tier: 'hard', activity: 'comment' },
  { key: 'long-chat', tier: 'hard', activity: 'chat' },
];

/** L'activité que la notification nomme pour ce gabarit (`chat` pour un gabarit hors du pool personnel). */
export const personalMissionActivity = (templateKey: string): PersonalActivity =>
  PERSONAL_POOL.find((entry) => entry.key === templateKey)?.activity ?? 'chat';

const tierOf = (level: number): MissionDifficulty => (level < 10 ? 'easy' : level < 30 ? 'medium' : 'hard');

export type PersonalMissionInput = {
  readonly userId: string;
  readonly dayKey: string;
  readonly level: number;
  readonly flameDays: number;
  /** La minute du jour LOCAL au moment du tirage, 0..1439. */
  readonly nowMinute: number;
  /** Vingt-quatre compteurs d'activité par heure locale ; `null` quand le compte n'a pas d'historique lisible. */
  readonly activeHours: readonly number[] | null;
  /** Ce que le compte fait déjà : un compte par signal d'axe (`axis:…`), qui pèse sur le tirage. */
  readonly usage: Readonly<Partial<Record<string, number>>>;
  /** Le compte parle au moins deux langues dans le jeu : les missions du Prisme lui sont ouvertes. */
  readonly multilingual: boolean;
  /** Les signaux des trois missions du jour : la personnelle ne les double pas. */
  readonly excludedSignals?: readonly MissionSignal[];
  /** Ce que le compte peut faire et fait d'ordinaire (#9635) : un gabarit hors de sa portée n'est pas tiré. */
  readonly profile?: MissionProfile;
};

export type PersonalMissionDraw = {
  readonly mission: DrawnMission;
  /** Minute locale de début et de fin, [début, fin[. */
  readonly startMinute: number;
  readonly endMinute: number;
};

const finite = (value: number | undefined): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);

const weightedIndex = (rng: () => number, weights: readonly number[]): number => {
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (total <= 0) return pickIndex(rng, weights.length);
  let ticket = rng() * total;
  const index = weights.findIndex((w) => (ticket -= w) < 0);
  return index === -1 ? weights.length - 1 : index;
};

/** Une activité par heure locale, sur 24 cases : les minutes hors de la journée sont ignorées. */
export function activeHoursHistogram(minutesOfDay: readonly number[]): number[] {
  const histogram = Array.from({ length: 24 }, () => 0);
  for (const minute of minutesOfDay) {
    if (Number.isFinite(minute) && minute >= 0 && minute < 1440) histogram[Math.floor(minute / 60)] = (histogram[Math.floor(minute / 60)] ?? 0) + 1;
  }
  return histogram;
}

/** Sans histoire lisible : le soir pèse le plus, le déjeuner ensuite. */
const defaultHourWeight = (hour: number): number => (hour >= 18 && hour <= 21 ? 3 : hour >= 12 && hour <= 13 ? 2 : 1);

const habitsKnown = (activeHours: readonly number[] | null): activeHours is readonly number[] =>
  activeHours !== null && activeHours.length === 24 && activeHours.reduce((sum, n) => sum + finite(n), 0) >= MIN_HABIT_SAMPLES;

const windowHoursOf = (startHour: number): number[] => Array.from({ length: WINDOW_HOURS }, (_, i) => startHour + i);

const hourWeights = (activeHours: readonly number[] | null, startHours: readonly number[]): number[] =>
  startHours.map((hour) =>
    habitsKnown(activeHours) ? 1 + windowHoursOf(hour).reduce((sum, h) => sum + finite(activeHours[h]), 0) : defaultHourWeight(hour),
  );

/**
 * La part de l'activité du compte qui tombe dans les trois heures d'une plage commençant à `startMinute`, lue sur
 * l'histogramme ; sans histogramme lisible, `PERSONAL_DEFAULT_WINDOW_SHARE`.
 */
export function personalWindowShare(activeHours: readonly number[] | null, startMinute: number): number {
  if (!habitsKnown(activeHours)) return PERSONAL_DEFAULT_WINDOW_SHARE;
  const total = activeHours.reduce((sum, n) => sum + finite(n), 0);
  const inside = windowHoursOf(Math.floor(startMinute / 60)).reduce((sum, h) => sum + finite(activeHours[h]), 0);
  return inside / total;
}

/** Ce que le compte fait d'habitude de ce geste pendant la plage ; `null` quand aucune habitude ne le mesure. */
const windowCapacity = (template: MissionTemplate, profile: MissionProfile, share: number): number | null => {
  if (template.habit === undefined) return null;
  const perDay = finite(profile.habits[template.habit.operation]);
  return perDay * (template.habit.ratio ?? 1) * share;
};

/** Le plafond d'objectif qu'une plage permet pour ce gabarit : jamais sous le plancher. */
const windowCap = (template: MissionTemplate, capacity: number | null): number =>
  Math.max(template.minTarget, capacity === null ? template.minTarget : Math.floor(capacity + 1e-9));

/** Un gabarit tient dans la plage : son plancher ne dépasse pas ce que le compte y fait d'habitude (un geste tient toujours). */
const reachable = (template: MissionTemplate, capacity: number | null): boolean =>
  template.minTarget <= 1 || (capacity !== null && capacity + 1e-9 >= template.minTarget);

/** Les heures de début encore tenables à cette minute locale : il reste au moins une heure de plage. */
const openStartHours = (nowMinute: number): number[] =>
  PERSONAL_WINDOW_START_HOURS.filter((hour) => hour * 60 + PERSONAL_WINDOW_MINUTES - nowMinute >= MIN_REMAINING_MINUTES);

/**
 * Une plage tient-elle encore aujourd'hui ? À demander AVANT de lire les habitudes du compte : quand la
 * réponse est non, `drawPersonalMission` rend `null` quelles que soient ses autres entrées.
 */
export const personalWindowStillFits = (nowMinute: number): boolean => openStartHours(nowMinute).length > 0;

type Candidate = { readonly entry: (typeof PERSONAL_POOL)[number]; readonly template: MissionTemplate };

/** Le plus facile du tirage : le plus petit plancher, puis la plus petite base, puis l'ordre du pool. */
const easiest = (pool: readonly Candidate[]): Candidate | undefined =>
  pool.reduce<Candidate | undefined>(
    (best, c) =>
      best === undefined ||
      c.template.minTarget < best.template.minTarget ||
      (c.template.minTarget === best.template.minTarget && c.template.baseTarget < best.template.baseTarget)
        ? c
        : best,
    undefined,
  );

export function drawPersonalMission(input: PersonalMissionInput): PersonalMissionDraw | null {
  const startHours = openStartHours(input.nowMinute);
  if (startHours.length === 0) return null;

  // La plage d'abord : la mission se choisit parmi celles qui y tiennent.
  const startHour = startHours[weightedIndex(seededRng({ userId: input.userId, dayKey: input.dayKey, salt: 'personal-window' }), hourWeights(input.activeHours, startHours))]!;
  const startMinute = startHour * 60;
  const share = personalWindowShare(input.activeHours, startMinute);

  const tier = tierOf(input.level);
  const excluded = new Set<string>(input.excludedSignals ?? []);
  const candidates = PERSONAL_POOL.filter((entry) => entry.tier === tier)
    .map((entry) => ({ entry, template: MISSION_TEMPLATES.find((t) => t.key === entry.key) }))
    .filter((c): c is Candidate => c.template !== undefined)
    .filter((c) => missionAvailableFor(c.template, input.profile));
  const open = candidates.filter((c) => !excluded.has(c.template.signal));
  const pool = open.length > 0 ? open : candidates;

  const profile = input.profile;
  const capacityOf = (template: MissionTemplate): number | null => (profile === undefined ? null : windowCapacity(template, profile, share));
  const tenable = profile === undefined ? pool : pool.filter(({ template }) => reachable(template, capacityOf(template)));

  const weights = tenable.map(({ template }) => {
    if (template.prism) return input.multilingual ? 3 : 0;
    return 1 + Math.min(6, Math.floor(Math.log2(1 + finite(input.usage[template.signal]))));
  });
  const drawn = tenable[weightedIndex(seededRng({ userId: input.userId, dayKey: input.dayKey, salt: 'personal-mission' }), weights)];
  const picked = drawn ?? easiest(pool);
  if (picked === undefined) return null;

  const { template } = picked;
  const targetCap = profile === undefined ? undefined : drawn === undefined ? template.minTarget : windowCap(template, capacityOf(template));
  return {
    mission: {
      ...drawnMissionOf({
        template,
        difficulty: tier,
        level: input.level,
        flameDays: input.flameDays,
        ...(profile ? { profile } : {}),
        ...(targetCap === undefined ? {} : { targetCap }),
      }),
      glory: 0,
    },
    startMinute,
    endMinute: startMinute + PERSONAL_WINDOW_MINUTES,
  };
}

export const PERSONAL_MISSION_STATES = ['upcoming', 'active', 'completed', 'missed'] as const;
export type PersonalMissionState = (typeof PERSONAL_MISSION_STATES)[number];

type Window = { readonly startsAt: Date; readonly endsAt: Date };

/** Début inclus, fin exclue : passé `endsAt`, la mission n'est plus réalisable. */
export const isPersonalMissionOpen = (params: Window & { readonly now: Date }): boolean =>
  params.now.getTime() >= params.startsAt.getTime() && params.now.getTime() < params.endsAt.getTime();

/** Réussie dès qu'elle est faite ; sinon à venir, en cours, ou manquée. */
export function personalMissionState(params: Window & { readonly completedAt: Date | null; readonly now: Date }): PersonalMissionState {
  if (params.completedAt !== null) return 'completed';
  if (params.now.getTime() < params.startsAt.getTime()) return 'upcoming';
  return params.now.getTime() < params.endsAt.getTime() ? 'active' : 'missed';
}
