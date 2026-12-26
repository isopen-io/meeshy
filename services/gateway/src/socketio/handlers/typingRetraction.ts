import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { widerTypingReach, type TypingReach } from '../typingBloodAudience';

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

/** `shown` : l'audience des débuts émis de cette rafale ; absente, la fin se juge sur toute la room. */
export type ActiveTyper = { conversationId: string; userId: string; username: string; displayName: string; reach: TypingReach; shown?: ShownAudience };
type ActiveTypers = Map<string, ActiveTyper[]>;

/** Un début retenu n'est montré qu'aux Sangs, par leur room personnelle. */
export const shownToBlood = (admittedUserIds: readonly string[], rooms: readonly string[]): ShownAudience => {
  const readers = new Set(admittedUserIds.filter((id) => rooms.includes(ROOMS.user(id))));
  return { keys: readers, judged: readers };
};

/**
 * La pastille est PAR COMPTE (#26558) : la dernière fin l'éteint chez tous ceux qui l'ont vue s'allumer, par
 * l'un ou l'autre appareil. Chaque appareil qui frappe porte donc la même mémoire, celle des débuts de tous,
 * et la même portée. Une portée ne se reprend qu'avec sa mémoire : seule, elle rejugerait toute la room.
 */
export const burstOfAnotherDevice = (typers: ActiveTypers, deviceIds: ReadonlySet<string> | undefined, conversationId: string): ActiveTyper | undefined =>
  [...(deviceIds ?? [])].flatMap((id) => typers.get(id) ?? []).find((typer) => typer.conversationId === conversationId && typer.shown !== undefined);

/** L'audience d'un début d'invité de lien n'est pas connue : elle efface la mémoire, qui ne décrirait plus tous ceux qui l'ont vu. */
export function rememberShown(typers: ActiveTypers, deviceIds: readonly string[], conversationId: string, reach: TypingReach, shown: ShownAudience | undefined): void {
  const noted = (typer: ActiveTyper): ActiveTyper =>
    shown === undefined ? { ...typer, shown } : { ...typer, reach: widerTypingReach(typer.reach, reach), shown: alsoShown(typer.shown, shown) };
  new Set(deviceIds).forEach((id) => {
    const tracked = typers.get(id);
    if (tracked) typers.set(id, tracked.map((typer) => (typer.conversationId === conversationId ? noted(typer) : typer)));
  });
}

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
