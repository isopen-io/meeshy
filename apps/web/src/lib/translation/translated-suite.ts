import type { Message } from '../api/types';
import { continues } from '../grouping';

/**
 * La suite qui contient ce message : celle que le fil dessine (`continues`, la loi de
 * regroupement partagée) — la même personne, le même jour du lecteur, et moins de trois
 * minutes de silence de voisin à voisin (#25144). `timeZone` est le calendrier que le fil
 * donne à `place` ; absent, le système, comme lui.
 */
export function suiteAround(messages: readonly Message[], messageId: string, timeZone?: string): readonly string[] {
  const at = messages.findIndex(({ id }) => id === messageId);
  if (at < 0) return [];
  const breaks = messages.flatMap((message, i) => (continues(messages[i - 1], message, timeZone) ? [] : [i]));
  const start = breaks.filter((i) => i <= at).at(-1) ?? 0;
  return messages.slice(start, breaks.find((i) => i > at)).map(({ id }) => id);
}
