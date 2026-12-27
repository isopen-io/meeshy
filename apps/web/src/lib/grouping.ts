import { continuesWithinDay, type GroupingTurn } from '@meeshy/shared/utils/message-grouping';
import type { TranslationAction } from '@meeshy/shared/utils/translation-display';
import { translationSuiteMark } from '@meeshy/shared/utils/translation-suite';

import type { Message } from './api/types';
import { currentInterfaceLanguage } from './interface-language';
import { protectionOf } from './reading-mode/protection';
import { endToEndSealed } from './view/end-to-end-sealed';
import { isSystemMessage } from './view/message-badges';
import { voicemailsUnderTheirCall } from './view/voicemail-placement';
import type { StickerFusionView } from './stickers/sticker-duos';

/**
 * LE REGROUPEMENT DES MESSAGES — la meme loi que iOS
 * (`Bubble/MessageDayGrouping.swift`), Android (`MessageGrouping.kt`) et la
 * Riviere : `@meeshy/shared/utils/message-grouping` en est le site UNIQUE
 * (#25144, decision porteur 2026-12-20).
 *
 * QUATRE criteres : MEME AUTEUR, MEME JOUR LOCAL, AUCUN des deux n'est un
 * message SYSTEME (#5936 — « un message systeme n'est pas une prise de
 * parole : il n'entre dans aucune suite, ni comme predecesseur ni comme
 * successeur »), et MOINS DE TROIS MINUTES depuis le message PRECEDENT : un
 * silence de trois minutes rompt la suite. La fenetre se mesure de voisin a
 * voisin — une suite de messages espaces de deux minutes reste UNE suite.
 *
 * L'ancienne loi n'avait « PAS de fenetre temporelle » : deux messages separes
 * de six heures dans la meme journee restaient groupes, et la suite portait
 * un seul nom, un seul avatar, pour une conversation reprise le soir. C'est
 * ce que la decision du 2026-12-20 retourne, sur les trois plateformes a la
 * fois.
 */
/**
 * Une horloge de message voyage en `Date` depuis la passerelle et en chaîne
 * ISO depuis une charge JSON non désérialisée. Les deux entrent ici : c'est
 * `new Date(x)` qui tranche, pas l'appelant.
 */
type Clock = Date | string;

const turnOf = (message: Message): GroupingTurn => ({
  senderId: message.senderId,
  isSystem: isSystemMessage(message),
  atMs: new Date(message.createdAt).getTime(),
});

/** `next` prolonge-t-il la suite de `previous` ? (`timeZone` : le calendrier du lecteur, le systeme si omis.) */
export function continues(previous: Message | undefined, next: Message | undefined, timeZone?: string): boolean {
  if (!previous || !next) return false;
  if (!sameLocalDay(previous.createdAt, next.createdAt, timeZone)) return false;
  return continuesWithinDay(turnOf(previous), turnOf(next));
}

/** Les parties calendaires (année/mois/jour) d'une date, dans un fuseau donné (le système si omis). */
function calendarParts(date: Date, timeZone?: string): { readonly year: number; readonly month: number; readonly day: number } {
  if (timeZone === undefined) {
    return { year: date.getFullYear(), month: date.getMonth(), day: date.getDate() };
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const read = (type: 'year' | 'month' | 'day'): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { year: read('year'), month: read('month') - 1, day: read('day') };
}

/** Différence en JOURS CALENDAIRES entre `from` et `to` (positive si `from` est avant `to`). */
function daysBetween(from: Date, to: Date, timeZone?: string): number {
  const a = calendarParts(from, timeZone);
  const b = calendarParts(to, timeZone);
  const aUtc = Date.UTC(a.year, a.month, a.day);
  const bUtc = Date.UTC(b.year, b.month, b.day);
  return Math.round((bUtc - aUtc) / 86_400_000);
}

export function sameLocalDay(a: Clock, b: Clock, timeZone?: string): boolean {
  return daysBetween(new Date(a), new Date(b), timeZone) === 0;
}

export type PlacedMessage = {
  readonly message: Message;
  /** Premier d'une suite du meme auteur le meme jour. */
  readonly head: boolean;
  /** DERNIER d'une suite — c'est LUI qui porte l'avatar et le nom (choix iOS). */
  readonly tail: boolean;
  /** Non nul quand ce message ouvre un nouveau JOUR : le libelle du separateur. */
  readonly opensDay: string | null;
  /** Ce message complète une moitié de sticker : il montre leur FUSION (#22853). */
  readonly fusion?: StickerFusionView;
  /**
   * LES DRAPEAUX DE LA SUITE (#24663) — posés par `place()` sur CHAQUE rangée :
   * les ids de toute la suite sur son DERNIER message TRADUISIBLE, `null`
   * ailleurs. Absent (rangée composée à la main) ⇒ la queue porte. Lire par
   * `carriesGroupFlags`, jamais directement.
   */
  readonly flagGroup?: readonly string[] | null;
  /** La marque de cette suite parle d'un AUTRE de ses membres : sa demande court, attend le réseau ou a échoué (#26433). */
  readonly flagAbout?: Message;
};

export type PlaceOptions = {
  readonly locale: string;
  readonly labels?: DayLabels;
  readonly timeZone?: string;
  /** L'horloge de la protection (un éphémère échu ne porte rien) ; `Date.now()` sinon. */
  readonly now?: number;
  /** Ce que ce message propose à ce lecteur, demandes comprises (#26314). Absent (lecture seule) : ce qui est déjà traduit. */
  readonly translationOf?: (message: Message) => TranslationAction;
};

/** Cette rangée porte-t-elle la bande de drapeaux de sa suite ? (#24663) */
export const carriesGroupFlags = (row: PlacedMessage): boolean =>
  row.flagGroup === undefined ? row.tail : row.flagGroup !== null;

const NO_ACTION: TranslationAction = { action: 'none' };
const alreadyTranslated = (message: Message): TranslationAction =>
  message.content.trim() !== '' && (message.translations ?? []).length > 0 ? { action: 'show-original' } : NO_ACTION;

/** Un message voilé, supprimé ou scellé n'a pas d'action : il ne porte donc pas celle de sa suite. */
const suiteActionOf = (message: Message, options: PlaceOptions, now: number): TranslationAction =>
  protectionOf(message, now) === 'standard' && !endToEndSealed(message) ? (options.translationOf ?? alreadyTranslated)(message) : NO_ACTION;

/** La marque d'une suite (#24663, #26433) : la loi partagée `translation-suite` dit qui la porte et de qui elle parle. */
const markedSuite = (run: readonly PlacedMessage[], actions: readonly TranslationAction[]): readonly PlacedMessage[] => {
  const mark = translationSuiteMark(run.map(({ message }, i) => ({ id: message.id, action: actions[i] ?? NO_ACTION })));
  const about = mark === null || mark.about === mark.bearer ? undefined : run.find(({ message }) => message.id === mark.about)?.message;
  return run.map((row) => (row.message.id === mark?.bearer ? { ...row, flagGroup: run.map(({ message }) => message.id), ...(about && { flagAbout: about }) } : { ...row, flagGroup: null }));
};

type KeptSuite = { readonly run: readonly PlacedMessage[]; readonly actions: readonly TranslationAction[]; readonly marked: readonly PlacedMessage[] };

/** Chaque suite, sous sa dernière rangée : sa marque et ses rangées restent les mêmes tant que ni ses messages ni leurs actions ne changent. */
const keptSuites = new WeakMap<PlacedMessage, KeptSuite>();

export const sameItems = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((item, i) => item === b[i]);

/** Les suites marquées ; `rows` vient de `placeRows`, dont les rangées gardent leur identité quand seules les actions changent. */
export function withSuiteMarks(rows: readonly PlacedMessage[], options: PlaceOptions): readonly PlacedMessage[] {
  const now = options.now ?? Date.now();
  let start = 0;
  return rows.flatMap((last, i) => {
    if (!last.tail) return [];
    const run = rows.slice(start, i + 1);
    start = i + 1;
    const actions = run.map(({ message }) => suiteActionOf(message, options, now));
    const kept = keptSuites.get(last);
    if (kept !== undefined && sameItems(kept.run, run) && sameItems(kept.actions, actions)) return kept.marked;
    const marked = markedSuite(run, actions);
    keptSuites.set(last, { run, actions, marked });
    return marked;
  });
}

/**
 * LA FUSION DU FIL (revue-correction #5813, défaut majeur 5) — `place()`,
 * juste en dessous, suppose un ordre ASCENDANT : c'est lui qui décide
 * `head`/`tail`/`opensDay` à partir des voisins d'INDICE. `[...confirmed,
 * ...pending]` (`routes/thread.tsx`, avant ce correctif) CONCATÉNAIT au lieu
 * de fusionner : `pending` (l'outbox) grandit dans l'ordre du GESTE (l'ordre
 * de saisie), `confirmed` (le cache) dans l'ordre du SERVEUR (`createdAt`) —
 * deux envois rapprochés dont le second répond plus vite s'affichaient donc
 * dans l'ordre INVERSE de leur saisie, et un renvoi après une reprise
 * plaçait le message repris APRÈS un message parti entre-temps alors que son
 * `createdAt` est plus ANCIEN. L'ordre changeait en prime au rechargement,
 * puisque le serveur, lui, trie toujours par `createdAt`.
 *
 * Départage STABLE par `id` : deux messages à la même milliseconde (un
 * bouchon de test, un double envoi très rapide) gardent un ordre
 * déterministe plutôt que celui, arbitraire, du tri natif sur des clés
 * égales.
 */
export function mergeTimeline(confirmed: readonly Message[], pending: readonly Message[]): readonly Message[] {
  const ordered = [...confirmed, ...pending].sort((a, b) => {
    const delta = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    return delta !== 0 ? delta : a.id.localeCompare(b.id);
  });
  return voicemailsUnderTheirCall(ordered);
}

export const place = (messages: readonly Message[], options: PlaceOptions): readonly PlacedMessage[] => withSuiteMarks(placeRows(messages, options), options);

export const placeRows = (messages: readonly Message[], options: PlaceOptions): readonly PlacedMessage[] =>
  messages.map((message, i) => {
    const previous = messages[i - 1];
    const next = messages[i + 1];
    return {
      message,
      head: !continues(previous, message, options.timeZone),
      tail: !continues(message, next, options.timeZone),
      opensDay:
        previous && sameLocalDay(previous.createdAt, message.createdAt, options.timeZone)
          ? null
          : dayLabel(message.createdAt, options),
    };
  });

/**
 * Les trois libellés relatifs — miroir des paramètres `today`/`yesterday`/
 * `dayBeforeYesterday` de `MessageDayLabel.label`. Sans `labels` explicites,
 * ils suivent la LOCALE du libellé (`dayLabelsFor`, #9710), comme le nom du
 * jour qu'ils précèdent.
 */
export type DayLabels = {
  readonly today: string;
  readonly yesterday: string;
  readonly dayBeforeYesterday: string;
};

export const FRENCH_DAY_LABELS: DayLabels = {
  today: "Aujourd'hui",
  yesterday: 'Hier',
  dayBeforeYesterday: 'Avant-hier',
};

/**
 * LES SEPT LANGUES DU PRODUIT (#9710) — valeurs du catalogue iOS
 * (`date.today`, `date.yesterday`, `date.dayBeforeYesterday`). Un fil lu en
 * anglais s'ouvrait sur « Aujourd'hui » suivi de noms de jours anglais : les
 * mots relatifs ne suivaient pas la locale que le reste du libellé suivait.
 */
const DAY_LABELS: Readonly<Record<string, DayLabels>> = {
  fr: FRENCH_DAY_LABELS,
  en: { today: 'Today', yesterday: 'Yesterday', dayBeforeYesterday: 'Day before yesterday' },
  es: { today: 'Hoy', yesterday: 'Ayer', dayBeforeYesterday: 'Anteayer' },
  pt: { today: 'Hoje', yesterday: 'Ontem', dayBeforeYesterday: 'Anteontem' },
  de: { today: 'Heute', yesterday: 'Gestern', dayBeforeYesterday: 'Vorgestern' },
  it: { today: 'Oggi', yesterday: 'Ieri', dayBeforeYesterday: "L'altro ieri" },
  ar: { today: 'اليوم', yesterday: 'أمس', dayBeforeYesterday: 'أول أمس' },
};

/** Hors des sept langues, les mots du navigateur (`Intl.RelativeTimeFormat`) ;
 * une locale qu'il ne connaît pas retombe sur le français, le défaut produit. */
function relativeDayLabels(locale: string): DayLabels {
  try {
    const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    return {
      today: capitalizeFirst(format.format(0, 'day'), locale),
      yesterday: capitalizeFirst(format.format(-1, 'day'), locale),
      dayBeforeYesterday: capitalizeFirst(format.format(-2, 'day'), locale),
    };
  } catch {
    return FRENCH_DAY_LABELS;
  }
}

export function dayLabelsFor(locale: string): DayLabels {
  const base = locale.trim().toLowerCase().split(/[-_]/u)[0] ?? '';
  return DAY_LABELS[base] ?? relativeDayLabels(locale);
}

/** Capitalise uniquement la première lettre — jamais tous les mots (`.toUpperCase()` capitaliserait la phrase entière). */
function capitalizeFirst(text: string, locale: string): string {
  if (text.length === 0) return text;
  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
}

function weekdayName(date: Date, locale: string, timeZone?: string): string {
  const formatter = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    ...(timeZone === undefined ? {} : { timeZone }),
  });
  return capitalizeFirst(formatter.format(date), locale);
}

function fullDate(date: Date, locale: string, timeZone: string | undefined, includeYear: boolean): string {
  const formatter = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(includeYear ? { year: 'numeric' as const } : {}),
    ...(timeZone === undefined ? {} : { timeZone }),
  });
  return capitalizeFirst(formatter.format(date), locale);
}

export type DayLabelOptions = {
  readonly now?: Date | number;
  readonly locale: string;
  readonly labels?: DayLabels;
  readonly timeZone?: string;
};

/**
 * Le libellé d'un séparateur de jour — miroir mot pour mot de
 * `MessageDayLabel.label` : J0 (et futur) → `today` ; J-1 → `yesterday` ;
 * J-2 → `dayBeforeYesterday` ; J-3..J-6 → jour de semaine localisé ; J-7+ →
 * jour de semaine + jour + mois (+ année si différente).
 *
 * `locale` est OBLIGATOIRE et c'est la langue d'INTERFACE (#10817) : un
 * séparateur de jour est du chrome, jamais du contenu — le Prisme du lecteur
 * n'a rien à y dire.
 */
export function dayLabel(iso: Clock, options: DayLabelOptions): string {
  const date = new Date(iso);
  const now = options.now === undefined ? new Date() : new Date(options.now);
  const labels = options.labels ?? dayLabelsFor(options.locale);
  const daysDiff = daysBetween(date, now, options.timeZone);

  // Une date au futur le même jour calendaire reste « Aujourd'hui ».
  if (daysDiff <= 0) return labels.today;
  if (daysDiff === 1) return labels.yesterday;
  if (daysDiff === 2) return labels.dayBeforeYesterday;
  if (daysDiff <= 6) return weekdayName(date, options.locale, options.timeZone);

  const sameYear = calendarParts(date, options.timeZone).year === calendarParts(now, options.timeZone).year;
  return fullDate(date, options.locale, options.timeZone, !sameYear);
}

/** L'heure d'une bulle — libellé d'INTERFACE (#10817) : elle suit la langue
 * d'interface, jamais un « fr-FR » figé ni la langue du contenu. */
export function time(iso: Clock, language: string = currentInterfaceLanguage()): string {
  return timeFormatterFor(language).format(new Date(iso));
}

/**
 * UN FORMATEUR PAR LANGUE, JAMAIS UN PAR RANGÉE (#22414) — chaque rangée du fil
 * lit son heure à chaque rendu, et `toLocaleTimeString(langue, options)`
 * construit un `Intl.DateTimeFormat` neuf à chaque appel : c'était presque tout
 * le coût d'une rangée quand le fil se re-rend pendant la frappe. Les langues
 * d'interface sont sept ; la table reste donc petite.
 */
const timeFormatters = new Map<string, Intl.DateTimeFormat>();

function timeFormatterFor(language: string): Intl.DateTimeFormat {
  const known = timeFormatters.get(language);
  if (known !== undefined) return known;
  const formatter = new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' });
  timeFormatters.set(language, formatter);
  return formatter;
}
