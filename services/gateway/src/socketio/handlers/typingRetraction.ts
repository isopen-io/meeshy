import { ROOMS } from '@meeshy/shared/types/socketio-events';

/**
 * Ceux à qui les débuts d'une rafale de frappe ont été montrés : `keys`, tous les occupants servis ;
 * `judged`, les comptes que la loi des cercles a admis (un lecteur invité n'a pas de cercle à lire).
 */
export type ShownAudience = { readonly keys: ReadonlySet<string>; readonly judged: ReadonlySet<string> };

export const shownBy = (occupantKeys: readonly string[], admittedUserIds: readonly string[], refused: ReadonlySet<string>): ShownAudience => ({
  keys: new Set(occupantKeys.filter((key) => !refused.has(key))),
  judged: new Set(admittedUserIds),
});

/** Une rafale répète ses débuts : qui en a vu un reste concerné par la fin. */
export const alsoShown = (before: ShownAudience | undefined, now: ShownAudience): ShownAudience => ({
  keys: new Set([...(before?.keys ?? []), ...now.keys]),
  judged: new Set([...(before?.judged ?? []), ...now.judged]),
});

/**
 * Les rooms que la fin d'une frappe n'atteint pas (#26459). Elle ne montre rien de neuf, elle retire une
 * pastille : un occupant qui n'a vu aucun début (refusé alors, ou arrivé depuis) en est exclu sans être
 * relu. La loi se repose à ceux qui l'ont vu, et à eux seuls : un blocage ou une baisse survenus pendant
 * la frappe coupent aussi la fin (#21083). `deniedAmong` qui échoue LÈVE, et l'appelant se tait.
 */
export async function roomsLeftOutOfRetraction(input: {
  readonly typerId: string;
  readonly occupantKeys: readonly string[];
  readonly shown: ShownAudience;
  readonly deniedAmong: (viewerIds: readonly string[]) => Promise<ReadonlySet<string>>;
}): Promise<string[]> {
  const viewers = input.occupantKeys.filter((key) => key !== input.typerId);
  const toJudge = viewers.filter((key) => input.shown.judged.has(key));
  const denied = toJudge.length === 0 ? new Set<string>() : await input.deniedAmong(toJudge);
  return viewers.filter((key) => !input.shown.keys.has(key) || denied.has(key)).map((key) => ROOMS.user(key));
}
