import type { QueryClient } from '@tanstack/react-query';

import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
import { compareRelationLevel, parseRelationLevel, type RelationLevel } from '@meeshy/shared/types/relation';
import { isPlatformTeam } from '@meeshy/shared/types/role-types';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';
import { RELATION_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/relation-event-names';

import { adminIdentityQueryOptions, type AdminIdentity } from '@/lib/api/admin';
import { createAggregateServer, recordOf, rerouted, type Block } from '@/lib/api/aggregated-reads';
import { apiDeps } from '@/lib/api/deps';
import type { HttpTransport } from '@/lib/api/http';
import { sincePageOpened } from '@/lib/api/page-age';
import { appQueryClient } from '@/lib/api/query-client';
import { RELATION_LINKS_QUERY_KEY, RELATION_LINKS_STALE_TIME, relationFloorsQueryOptions, relationLinksQueryOptions, type RelationDeps, type RelationFloors, type RelationLink } from '@/lib/api/relations';
import { watchRealtime, type WatchRealtime } from '@/lib/api/watch-realtime';
import type { SocketClient } from '@/lib/net/socket';

import { opensOutgoing, opensState, reachOf, stateKindOf, statePath, TOP_RELATION_LEVEL, type RelationOutgoing, type RelationStateKind } from './state-kinds';

/**
 * **LE RATTRAPAGE DES ÉTATS DE PROCHES, UNE SEULE FOIS** (#26644, #26659) — batterie, sommeil, chute, SOS… quatorze
 * hôtes relisaient chacun sa liste à chaque socket accrochée, pour un compte sans aucun proche comme pour les autres :
 * 14 `GET` par chargement de page. Ce module est la seule porte de ces lectures.
 *
 * 1. **La porte.** Un état n'est demandé que si un de mes liens atteint le niveau que la loi des cercles exige pour
 *    lui (`state-kinds.ts`). Personne à ce niveau ⇒ liste vide SANS requête : c'est ce que la passerelle répondrait.
 * 2. **L'agrégat.** Ce que la porte laisse passer part en une lecture (`GET /relations/states?kinds=…`) et chaque hôte
 *    reçoit son bloc par le décodeur qu'il avait déjà : la porte est un TRANSPORT ({@link RelationStates.deps}). Le
 *    repli d'une passerelle plus ancienne vit dans `aggregated-reads.ts`.
 * 3. **Le lien qui monte.** `relation:level-raised` relit mes liens et raccroche les hôtes que ce niveau ouvre.
 * 4. **La coupure.** Une socket qui se réauthentifie n'a rien vu de l'intervalle : tous les hôtes rattrapent, par la
 *    même porte et le même agrégat (#26683).
 *
 * **LE DOUTE OUVRE, il ne ferme pas** : un SOS reçu ne se manque pas. Liens illisibles ou trop lents, rôle inconnu,
 * liste proche du plafond du serveur ⇒ tout est demandé. Un compte de l'équipe est servi sans lien (#16623) : c'est son
 * rôle qui ouvre. Et ce qui FERME est une lecture de cette page, jamais la copie gardée : un lien a pu monter pendant
 * que l'application était fermée. La copie gardée, elle, suffit à ouvrir.
 */

type Waiting = { readonly kind: RelationStateKind; readonly resolve: (block: Block) => void };
type Round = { readonly owner: string | null; readonly waiting: readonly Waiting[] };
type Reach = { readonly level: RelationLevel; readonly floors: RelationFloors };

const NOBODY: Block = { ok: true, data: { items: [] } };
const EVERYTHING: Reach = { level: TOP_RELATION_LEVEL, floors: {} };

/** Les hôtes s'accrochent en quelques dizaines de millisecondes, chacun depuis son chunk : on les attend un instant. */
const GATHER_MS = 200;
/** Des liens plus lents que cela ne retiennent plus un SOS : tout est demandé. */
const REACH_DEADLINE_MS = 5_000;
/** Une première authentification plus lente que cela vaut une coupure : la lecture faite à l'accroche a vieilli, ou échoué. */
const FIRST_AUTHENTICATION_MS = 5_000;

const waitFor = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type GateDeps = {
  readonly client: QueryClient;
  readonly deps: RelationDeps;
  /** Le rôle du compte ; `null` ou une erreur : inconnu, donc ouvert. */
  readonly role: () => Promise<string | null>;
  /** Quand la page s'est ouverte : une copie des liens plus ancienne ne ferme rien. */
  readonly openedAt?: number | undefined;
};

function createReachGate({ client, deps, role, openedAt }: GateDeps) {
  /** Le plancher servi ne se lit que s'il peut ouvrir davantage que la table embarquée. */
  const floorsAt = async (level: RelationLevel): Promise<RelationFloors> =>
    level === TOP_RELATION_LEVEL || compareRelationLevel(level, 'ACQUAINTANCE') < 0
      ? {}
      : client.fetchQuery({ ...relationFloorsQueryOptions(deps), retry: false }).catch(() => ({}));

  const heldFloors = (): RelationFloors => client.getQueryData<RelationFloors>(relationFloorsQueryOptions(deps).queryKey) ?? {};

  return {
    heldFloors,
    held: (): Reach => ({ level: reachOf(client.getQueryData<readonly RelationLink[]>(RELATION_LINKS_QUERY_KEY) ?? []), floors: heldFloors() }),
    read: async (): Promise<Reach> => {
      const team = role().then((known) => known === null || isPlatformTeam(known), () => true);
      const staleTime = Math.min(RELATION_LINKS_STALE_TIME, sincePageOpened(openedAt));
      const linked = await client.fetchQuery({ ...relationLinksQueryOptions(deps), staleTime, retry: false }).then(reachOf, () => TOP_RELATION_LEVEL);
      const level = linked === TOP_RELATION_LEVEL || (await team) ? TOP_RELATION_LEVEL : linked;
      return { level, floors: await floorsAt(level) };
    },
  };
}

type ReachGate = ReturnType<typeof createReachGate>;

function createStateReader({ gate, transport, wait }: { readonly gate: ReachGate; readonly transport: HttpTransport; readonly wait: (ms: number) => Promise<void> }) {
  const serve = createAggregateServer({
    transport,
    aggregatePath: (kinds) => `${relationsEndpoints.states}?kinds=${kinds.join(',')}`,
    blocksOf: (data) => recordOf(data)?.states,
    insists: (kind) => kind === 'sos',
  });
  let round: Round | null = null;

  const answer = async (owner: string | null): Promise<void> => {
    const reading = Promise.race([gate.read(), wait(REACH_DEADLINE_MS).then(() => EVERYTHING)]);
    await wait(GATHER_MS);
    const held = gate.held();
    const heldOpensAll = round !== null && round.waiting.every(({ kind }) => opensState(kind, held.level, held.floors));
    const { level, floors } = heldOpensAll ? held : await reading;
    if (round === null || round.owner !== owner) return;
    const { waiting } = round;
    round = null;
    waiting.filter(({ kind }) => !opensState(kind, level, floors)).forEach(({ resolve }) => resolve(NOBODY));
    await serve(waiting.filter(({ kind }) => opensState(kind, level, floors)).map(({ kind, resolve }) => ({ name: kind, path: statePath(kind), resolve })));
  };

  return (kind: RelationStateKind): Promise<Block> =>
    new Promise((resolve) => {
      const owner = transport.identity?.() ?? null;
      const joined = round !== null && round.owner === owner ? round.waiting : null;
      round = { owner, waiting: [...(joined ?? []), { kind, resolve }] };
      if (joined === null) void answer(owner);
    });
}

/**
 * Une écoute par socket : les hôtes accrochés s'y inscrivent, un lien qui monte raccroche ceux qu'il ouvre, et une
 * socket qui se RÉAUTHENTIFIE après une coupure les raccroche tous (#26683) — le même objet socket reprend, donc rien
 * d'autre ne leur dit de rattraper. La porte et l'agrégat font du tout UNE lecture, ou aucune sans lien.
 */
function createHostBoard(onLinksMayHaveChanged: () => void, now: () => number) {
  type Host = (level: RelationLevel | null) => void;
  const boards = new Map<SocketClient, { readonly hosts: Set<Host>; readonly close: () => void }>();

  const open = (socket: SocketClient) => {
    const hosts = new Set<Host>();
    const openedAt = now();
    let missed = !socket.connected;
    let everCut = false;
    const rattach = (level: RelationLevel | null): void => {
      onLinksMayHaveChanged();
      [...hosts].forEach((host) => host(level));
    };
    const listener = (payload: unknown): void => rattach(parseRelationLevel(recordOf(payload)?.level));
    const onCut = (): void => {
      missed = true;
      everCut = true;
    };
    const onAuthenticated = (): void => {
      const catchUp = missed && (everCut || now() - openedAt > FIRST_AUTHENTICATION_MS);
      missed = false;
      if (catchUp) rattach(null);
    };
    socket.on<unknown>(RELATION_SERVER_EVENTS.RELATION_LEVEL_RAISED, listener);
    socket.on<unknown>('disconnect', onCut);
    socket.on<unknown>(SERVER_EVENTS.AUTHENTICATED, onAuthenticated);
    const board = {
      hosts,
      close: () => {
        socket.off<unknown>(RELATION_SERVER_EVENTS.RELATION_LEVEL_RAISED, listener);
        socket.off<unknown>('disconnect', onCut);
        socket.off<unknown>(SERVER_EVENTS.AUTHENTICATED, onAuthenticated);
        boards.delete(socket);
      },
    };
    boards.set(socket, board);
    return board;
  };

  return (socket: SocketClient, host: Host): (() => void) => {
    const board = boards.get(socket) ?? open(socket);
    board.hosts.add(host);
    return () => {
      board.hosts.delete(host);
      if (board.hosts.size === 0) board.close();
    };
  };
}

export type RelationStates = {
  /** Les dépendances à remettre à `load…Snapshot` : chaque lecture d'état passe par la porte, tout le reste traverse. */
  readonly deps: RelationDeps;
  readonly read: (kind: RelationStateKind) => Promise<Block>;
  /** La socket vivante, raccrochée quand un lien monte au niveau que `kind` exige et après chaque coupure. */
  readonly watch: (kind: RelationStateKind) => WatchRealtime;
  /** Quelqu'un peut-il recevoir ceci de moi ? Le doute répond oui. */
  readonly reaches: (outgoing: RelationOutgoing) => Promise<boolean>;
};

export function createRelationStates({
  client,
  deps,
  role,
  watch,
  openedAt,
  wait = waitFor,
  now = Date.now,
}: {
  readonly client: QueryClient;
  readonly deps: RelationDeps;
  readonly role: GateDeps['role'];
  readonly watch: WatchRealtime;
  readonly openedAt?: number;
  readonly wait?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}): RelationStates {
  const gate = createReachGate({ client, deps, role, openedAt });
  const read = createStateReader({ gate, transport: deps.transport, wait });
  const enlist = createHostBoard(() => void client.invalidateQueries({ queryKey: RELATION_LINKS_QUERY_KEY, exact: true }, { cancelRefetch: false }), now);

  const readPath = (path: string): Promise<Block> | null => {
    const kind = stateKindOf(path);
    return kind === null ? null : read(kind);
  };

  return {
    deps: { source: deps.source, transport: rerouted(deps.transport, readPath) },
    read,
    watch: (kind) => (watcher) =>
      watch((socket) => {
        let detach = watcher(socket);
        const leave = enlist(socket, (level) => {
          if (level !== null && !opensState(kind, level, gate.heldFloors())) return;
          detach();
          detach = watcher(socket);
        });
        return () => {
          leave();
          detach();
        };
      }),
    reaches: async (outgoing) => {
      const { level, floors } = await gate.read();
      return opensOutgoing(outgoing, level, floors);
    },
  };
}

/**
 * Le rôle est celui que le menu lit déjà (`GET /me/permissions`, même clé) : aucune lecture de plus. Un refus déjà reçu
 * ne se redemande pas non plus : le rôle reste inconnu, donc ouvert, et c'est le menu qui le relira.
 */
export function roleServedTo(client: QueryClient, deps: RelationDeps): GateDeps['role'] {
  const options = adminIdentityQueryOptions(deps);
  return async () => {
    const known = client.getQueryState<AdminIdentity>(options.queryKey);
    if (known?.status === 'error' && known.fetchStatus === 'idle') return known.data?.role ?? null;
    return (await client.fetchQuery(options)).role;
  };
}

const roleOfThisAccount = roleServedTo(appQueryClient, apiDeps);

/** La porte de l'onglet. La source de démonstration n'a pas de compte : son rôle est inconnu, rien ne part vers la passerelle. */
export const relationStates = createRelationStates({
  client: appQueryClient,
  deps: apiDeps,
  role: async () => (__FIXTURES__ && apiDeps.source === 'fixtures' ? null : roleOfThisAccount()),
  watch: watchRealtime,
});
