import type { Message } from '../api/types';
import { continues } from '../grouping';

/** La suite qui contient ce message : les messages consécutifs d'une même personne, le même jour. */
export function suiteAround(messages: readonly Message[], messageId: string): readonly string[] {
  const at = messages.findIndex(({ id }) => id === messageId);
  if (at < 0) return [];
  const breaks = messages.flatMap((message, i) => (continues(messages[i - 1], message) ? [] : [i]));
  const start = breaks.filter((i) => i <= at).at(-1) ?? 0;
  return messages.slice(start, breaks.find((i) => i > at)).map(({ id }) => id);
}
