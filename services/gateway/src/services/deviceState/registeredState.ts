/**
 * LE RELAIS COMMUN DES ÉTATS RANGÉS AVEC LEURS LECTEURS (#26479) — sommeil, déplacement, pas du jour. L'état d'un
 * émetteur est rangé avec `servedTo`, les lecteurs à qui il a été servi : qui en sort reçoit son effacement, et lui
 * seul. Tout ce qui sert, efface ou écrit ce registre passe sous le verrou de l'émetteur : un envoi et un retrait de
 * la même paire ne s'entrelacent jamais.
 *
 * Chaque état garde chez lui son rapport, sa loi d'accès, son rangement et ses événements, réunis dans une
 * {@link RegisteredStateRule} ; ici, rien que ce qui est identique. AUCUN push, aucune ligne `Notification`, aucun
 * journal : un échec remonte à l'appelant.
 */
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import type { ServerEmitArgs, ServerEmitIO } from '../../socketio/serverEmit';
import { ReachabilityBusyError } from '../phoneReachability/phoneReachabilityStore';
import type { EmitterFeatureParams } from '../relations/emitterFeatureAccess';
import { sharedReads } from '../relations/sharedReads';

export type RegisteredStateDeps<Db, Cache> = {
  readonly prisma: Db;
  readonly cache: Cache;
  readonly io: ServerEmitIO | undefined;
  readonly now: () => number;
};

type Registered = { readonly servedTo: readonly string[] };

export type RegisteredStateRule<Db extends object, Cache, Stored extends Registered, State> = {
  readonly read: (cache: Cache, emitterId: string) => Promise<Stored | null>;
  readonly store: (cache: Cache, emitterId: string, record: Stored, now: number) => Promise<void>;
  readonly clear: (cache: Cache, emitterId: string) => Promise<void>;
  readonly withLock: <T>(cache: Cache, emitterId: string, run: () => Promise<T>) => Promise<T>;
  /** Un état rangé mais passé se tait ; sans cette règle, tout état rangé est vivant. */
  readonly live?: (stored: Stored, now: number) => boolean;
  /** Ce qu'un lecteur reçoit, ou `null`. */
  readonly served: (emitterId: string, stored: Stored, now: number) => State | null;
  /** L'émetteur a-t-il encore le droit de partager : accord courant, aucune coupure, compte utilisable ? */
  readonly open: (prisma: Db, emitterId: string, now: Date) => Promise<boolean>;
  readonly allowedAmong: (prisma: Db, params: EmitterFeatureParams) => Promise<ReadonlySet<string>>;
  readonly candidatesOf: (prisma: Db, userId: string) => Promise<readonly string[]>;
  readonly updated: (state: State) => ServerEmitArgs;
  readonly cleared: (emitterId: string) => ServerEmitArgs;
  /** Quand rien n'est servable au rejeu : l'état disparaît, ou il se tait jusqu'à son expiration. */
  readonly unservable: 'drop' | 'keep';
  /** À la reconnexion, relire `open` sous le verrou avant de servir. */
  readonly snapshotRereadsOpen?: true;
};

/** Un canal en panne ne défait jamais ce qui est déjà rangé. */
export const safely = (send: () => void): void => {
  try {
    send();
  } catch {
    /* rien : l'état est déjà rangé */
  }
};

/** Les états servis par ces émetteurs ; un émetteur dont le verrou reste pris se tait, toute autre erreur remonte. */
export async function servedUnlessBusy<State>(emitterIds: readonly string[], read: (emitterId: string) => Promise<State | null>): Promise<readonly State[]> {
  const served = await Promise.all(emitterIds.map(async (emitterId): Promise<readonly State[]> => {
    try {
      const state = await read(emitterId);
      return state === null ? [] : [state];
    } catch (error) {
      if (error instanceof ReachabilityBusyError) return [];
      throw error;
    }
  }));
  return served.flat();
}

export function registeredStateRelay<Db extends object, Cache, Stored extends Registered, State>(rule: RegisteredStateRule<Db, Cache, Stored, State>) {
  type Deps = RegisteredStateDeps<Db, Cache>;

  const nowDate = (deps: Deps): Date => new Date(deps.now());

  const send = (deps: Deps, readerId: string, compose: () => ServerEmitArgs): void =>
    safely(() => deps.io?.to(ROOMS.user(readerId)).emit(...compose()));

  const emitUpdated = (deps: Deps, readerId: string, state: State): void => send(deps, readerId, () => rule.updated(state));
  const emitCleared = (deps: Deps, readerId: string, emitterId: string): void => send(deps, readerId, () => rule.cleared(emitterId));

  const readLive = async (deps: Deps, emitterId: string): Promise<Stored | null> => {
    const stored = await rule.read(deps.cache, emitterId);
    return stored !== null && (rule.live === undefined || rule.live(stored, deps.now())) ? stored : null;
  };

  const allowedAmong = (deps: Deps, emitterId: string, readerIds: readonly string[]): Promise<ReadonlySet<string>> =>
    readerIds.length === 0
      ? Promise.resolve(new Set<string>())
      : rule.allowedAmong(deps.prisma, { subjectId: emitterId, otherIds: [...new Set(readerIds)], subjectIs: 'target', now: nowDate(deps) });

  /** L'état n'a plus le droit d'exister : la clé disparaît et l'effacement part vers TOUT le registre. SOUS le verrou. */
  async function dropEverywhere(deps: Deps, emitterId: string): Promise<void> {
    const stored = await rule.read(deps.cache, emitterId);
    if (stored === null) return;
    await rule.clear(deps.cache, emitterId);
    stored.servedTo.forEach((id) => emitCleared(deps, id, emitterId));
  }

  /** Qui est servi après un rapport : la loi juge l'audience et le registre d'un coup ; sans état à servir, personne. */
  async function serving(deps: Deps, emitterId: string, params: { readonly state: State | null; readonly audience: readonly string[]; readonly registered: readonly string[] }) {
    const { state, audience, registered } = params;
    const allowed = state === null ? new Set<string>() : await allowedAmong(deps, emitterId, [...audience, ...registered]);
    const served = [...allowed];
    return { served, gone: registered.filter((id) => !allowed.has(id)), fresh: served.filter((id) => !registered.includes(id)) };
  }

  /**
   * Rejuge, SOUS le verrou de l'émetteur, les lecteurs `readerIds` (ou tout le registre) : qui la loi sert et n'avait
   * pas l'état le reçoit ; qui figurait au registre et ne l'est plus le voit s'effacer. Un émetteur qui n'a plus le
   * droit de partager voit son état s'effacer chez tous.
   */
  async function rejudge(deps: Deps, emitterId: string, readerIds: readonly string[] | 'registered'): Promise<void> {
    await rule.withLock(deps.cache, emitterId, async () => {
      const stored = await readLive(deps, emitterId);
      if (stored === null) return;
      const state = rule.served(emitterId, stored, deps.now());
      if (state === null && rule.unservable === 'drop') return dropEverywhere(deps, emitterId);
      if (!(await rule.open(deps.prisma, emitterId, nowDate(deps)))) return dropEverywhere(deps, emitterId);
      if (state === null) return;
      const scope = readerIds === 'registered' ? stored.servedTo : readerIds;
      const allowed = await allowedAmong(deps, emitterId, scope);
      const gone = stored.servedTo.filter((id) => scope.includes(id) && !allowed.has(id));
      const fresh = scope.filter((id) => allowed.has(id) && !stored.servedTo.includes(id));
      if (gone.length === 0 && fresh.length === 0) return;
      await rule.store(deps.cache, emitterId, { ...stored, servedTo: [...stored.servedTo.filter((id) => !gone.includes(id)), ...fresh] }, deps.now());
      gone.forEach((id) => emitCleared(deps, id, emitterId));
      fresh.forEach((id) => emitUpdated(deps, id, state));
    });
  }

  /** Rejuge `readerId` chez `emitterId`, seulement s'il y a été servi. */
  async function rejudgeIfServed(deps: Deps, emitterId: string, readerId: string): Promise<void> {
    const stored = await rule.read(deps.cache, emitterId);
    if (stored?.servedTo.includes(readerId)) await rejudge(deps, emitterId, [readerId]);
  }

  /** Rejoue une paire dans les DEUX sens après un changement de lien, de blocage ou d'accord. */
  async function refreshBetween(deps: Deps, params: { readonly userA: string; readonly userB: string }): Promise<void> {
    for (const [emitterId, readerId] of [[params.userA, params.userB], [params.userB, params.userA]] as const) {
      await rejudge(deps, emitterId, [readerId]);
    }
  }

  /**
   * Ce que `readerId` voit, à la connexion. Chaque émetteur autorisé est relu et rejugé sous son verrou, et ne range le
   * lecteur à son registre que s'il lui sert un état ; un verrou resté pris le tait.
   */
  async function snapshotFor(deps: Deps, readerId: string): Promise<{ readonly items: readonly State[] }> {
    const reads = sharedReads(deps.prisma);
    const candidates = await rule.candidatesOf(reads, readerId);
    if (candidates.length === 0) return { items: [] };
    const allowed = await rule.allowedAmong(reads, { subjectId: readerId, otherIds: candidates, subjectIs: 'viewer', now: nowDate(deps) });
    const items = await servedUnlessBusy([...allowed], (emitterId) => rule.withLock(deps.cache, emitterId, async () => {
      const stored = await readLive(deps, emitterId);
      const state = stored === null ? null : rule.served(emitterId, stored, deps.now());
      if (stored === null || state === null) return null;
      if (rule.snapshotRereadsOpen && !(await rule.open(deps.prisma, emitterId, nowDate(deps)))) return null;
      if (!(await allowedAmong(deps, emitterId, [readerId])).has(readerId)) return null;
      if (!stored.servedTo.includes(readerId)) await rule.store(deps.cache, emitterId, { ...stored, servedTo: [...stored.servedTo, readerId] }, deps.now());
      return state;
    }));
    return { items };
  }

  return { send, emitUpdated, emitCleared, dropEverywhere, serving, rejudge, rejudgeIfServed, refreshBetween, snapshotFor };
}
