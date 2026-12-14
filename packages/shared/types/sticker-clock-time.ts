/**
 * L'heure qu'une valeur saisie écrit, en heures et minutes : « 19:53 »,
 * « 7h15 », « 19 h 53 », « 20 h », et sur 12 heures « 7:53 PM », « 7:53 p.m. »
 * (ce que pré-remplit une locale américaine, #23637). `null` pour ce qui
 * n'est pas une heure.
 *
 * La lisent les aiguilles d'un cadran (`sticker-catalogue-instants.ts`, qui la
 * réexporte) et les jauges qui lisent une heure (`sticker-gauge.ts`, #23532) :
 * un module feuille, pour que les deux la partagent sans cycle d'import.
 */
export function catalogueInstantClockTime(value: string): { readonly hours: number; readonly minutes: number } | null {
  const found = /^\s*(\d{1,2})\s*(?:[:h.]\s*(\d{2})?)\s*(?:([ap])\.?\s*m\.?)?\s*$/iu.exec(value);
  if (found === null) return null;
  const written = Number(found[1]);
  const minutes = found[2] === undefined ? 0 : Number(found[2]);
  const meridiem = found[3]?.toLowerCase();
  if (minutes >= 60) return null;
  if (meridiem === undefined) return written < 24 ? { hours: written, minutes } : null;
  if (written < 1 || written > 12) return null;
  return { hours: (written % 12) + (meridiem === 'p' ? 12 : 0), minutes };
}
