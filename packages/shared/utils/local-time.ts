/**
 * L'HEURE LOCALE (#18739) — les fonctions PURES du fuseau : sa forme canonique, son décalage à un
 * instant, et la seule question que l'interface pose : « son heure diffère-t-elle de la mienne
 * MAINTENANT ? ». Un fuseau illisible ne diffère jamais : il n'y a rien à afficher.
 */

/** Une région et une ville (`Europe/Paris`), ou un nom historique sans signe (`UTC`, `GMT`, `EST5EDT`) : jamais un décalage brut. */
const IANA_SHAPE = /^(?:[A-Z]{3,4}(?:\d[A-Z]{3,4})?|[A-Za-z][A-Za-z_-]*(?:\/[A-Za-z0-9_+-]+){1,2})$/;
const MAX_LENGTH = 64;

/** Le fuseau sous sa forme canonique (`Europe/Paris`), ou `null` s'il n'est pas un identifiant IANA reconnu. */
export const canonicalTimeZone = (value: string): string | null => {
  if (value.length === 0 || value.length > MAX_LENGTH || !IANA_SHAPE.test(value)) return null;
  try {
    const resolved = new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone;
    return IANA_SHAPE.test(resolved) ? resolved : null;
  } catch {
    return null;
  }
};

const PART_TYPES = ['year', 'month', 'day', 'hour', 'minute', 'second'] as const;

/** Le décalage du fuseau sur UTC à cet instant, en minutes (Paris l'été : 120) ; `null` s'il est illisible. */
export const timeZoneOffsetMinutes = (timeZone: string, at: Date): number | null => {
  const zone = canonicalTimeZone(timeZone);
  if (zone === null) return null;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at);
  const value = (type: (typeof PART_TYPES)[number]): number => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const local = Date.UTC(value('year'), value('month') - 1, value('day'), value('hour'), value('minute'), value('second'));
  const utc = Math.floor(at.getTime() / 1000) * 1000;
  return Math.round((local - utc) / 60_000);
};

/** L'heure de l'autre s'affiche-t-elle ? Seulement quand les deux décalages sont lisibles et différents à `at`. */
export const timeZonesDiffer = (mine: string, theirs: string, at: Date): boolean => {
  const a = timeZoneOffsetMinutes(mine, at);
  const b = timeZoneOffsetMinutes(theirs, at);
  return a !== null && b !== null && a !== b;
};
