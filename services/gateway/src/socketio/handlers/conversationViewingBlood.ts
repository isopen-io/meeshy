/**
 * « EST DANS LA CONVERSATION » ENTRE SANGS (#25217) — le regard d'un compte qui
 * coupe sa présence ne part qu'à ses Sangs.
 *
 * « La configuration fantôme ne s'applique pas au Sang. » `ConversationViewingHandler`
 * décide QUAND un regard s'annonce ; ce registre tient ceux qu'il ne peut pas
 * annoncer à la room, et les porte aux rooms PERSONNELLES des Sangs du sujet,
 * participants vivants de la conversation (`conversationBloodReaders` : la loi
 * de `bloodBondedAmong`, blocage et accord compris). Les rooms personnelles
 * traversent l'adaptateur Redis comme la room de conversation.
 *
 * Ce registre est LOCAL au processus, et c'est délibéré : il n'écrit pas le sac
 * de grappe (`viewingDeviceRegistry`), sans quoi tout nœud nommerait le fantôme
 * dans l'instantané de N'IMPORTE QUEL lecteur, et la sonde « conversation
 * ouverte » (`isViewingAny`) changerait de réponse pour lui. Ce qu'il coûte au-delà
 * d'un nœud : un Sang rattaché à un AUTRE nœud ne lit pas le fantôme dans son
 * instantané — il reçoit l'arrivée, l'activité et le départ, qui voyagent par
 * sa room. La dégradation montre moins, jamais plus.
 *
 * Les Sangs sont relus au pas de rafraîchissement du filtre d'annonce (#16752),
 * jamais à chaque pouls. Une rétractation atteint TOUS ceux qui ont reçu
 * l'arrivée (`announced`), même un lien rompu depuis : une rétractation ne se
 * filtre pas (même arbitrage que `retract`). Un Sang apparu entre deux relectures
 * reçoit l'arrivée qui lui manquait.
 */
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { ViewingEvent } from '@meeshy/shared/types/socketio-events';
import type { ServerEmitTarget } from '../serverEmit';
import { MAX_VIEWED_CONVERSATIONS } from './conversationViewingLimits';

type ViewingEventName =
  | typeof SERVER_EVENTS.VIEWING_START
  | typeof SERVER_EVENTS.VIEWING_STOP
  | typeof SERVER_EVENTS.VIEWING_ACTIVITY;

export type BloodViewingDeps = {
  readonly io: { to(room: string): { except(rooms: string[]): ServerEmitTarget } };
  readonly readersOf: (userId: string, conversationId: string) => Promise<ReadonlySet<string>>;
  readonly now: () => number;
  readonly refreshMs: number;
  readonly onEmitError: (error: unknown, event: ViewingEventName, conversationId: string) => void;
};

type Held = {
  readonly readers: ReadonlySet<string>;
  readonly announced: ReadonlySet<string>;
  readonly at: number;
};

type GhostViewing = { readonly userId: string; readonly held: ReadonlyMap<string, Held> };

const union = (a: Iterable<string>, b: Iterable<string>): ReadonlySet<string> => new Set([...a, ...b]);

export class BloodViewings {
  private readonly bySocket = new Map<string, GhostViewing>();

  constructor(private readonly deps: BloodViewingDeps) {}

  holds(socketId: string, conversationId?: string): boolean {
    const held = this.bySocket.get(socketId)?.held;
    if (!held) return false;
    return conversationId === undefined || held.has(conversationId);
  }

  async open(socketId: string, userId: string, conversationId: string): Promise<void> {
    const before = [...(this.bySocket.get(socketId)?.held.keys() ?? [])];
    if (!before.includes(conversationId)) {
      this.close(socketId, before.slice(0, Math.max(0, before.length - MAX_VIEWED_CONVERSATIONS + 1)));
    }
    const readers = await this.deps.readersOf(userId, conversationId);
    const wasHere = this.isHere(userId, conversationId);
    const previous = this.bySocket.get(socketId)?.held.get(conversationId);
    this.hold(socketId, userId, conversationId, {
      readers,
      announced: union(previous?.announced ?? [], readers),
      at: this.deps.now(),
    });
    if (!wasHere) this.emit(SERVER_EVENTS.VIEWING_START, { userId, conversationId }, readers);
  }

  async activity(socketId: string, conversationId: string, focus: { readonly focus?: true }): Promise<void> {
    const viewing = this.bySocket.get(socketId);
    const held = viewing?.held.get(conversationId);
    if (!viewing || !held) return;
    const due = this.deps.now() - held.at >= this.deps.refreshMs;
    const readers = due ? await this.deps.readersOf(viewing.userId, conversationId) : held.readers;
    if (!this.holds(socketId, conversationId)) return;
    if (due) {
      const newcomers = [...readers].filter(id => !held.announced.has(id));
      this.hold(socketId, viewing.userId, conversationId, {
        readers,
        announced: union(held.announced, readers),
        at: this.deps.now(),
      });
      this.emit(SERVER_EVENTS.VIEWING_START, { userId: viewing.userId, conversationId }, newcomers);
    }
    this.emit(SERVER_EVENTS.VIEWING_ACTIVITY, { userId: viewing.userId, conversationId, ...focus }, readers);
  }

  /** Ferme ces conversations (toutes sans liste) ; le départ part si plus aucun appareil local du sujet ne regarde. */
  close(socketId: string, conversationIds?: readonly string[]): void {
    const viewing = this.bySocket.get(socketId);
    if (!viewing) return;
    const leaving = [...viewing.held.entries()].filter(([id]) => !conversationIds || conversationIds.includes(id));
    if (leaving.length === 0) return;
    this.drop(socketId, leaving.map(([id]) => id));
    leaving
      .filter(([conversationId]) => !this.isHere(viewing.userId, conversationId))
      .forEach(([conversationId, held]) =>
        this.emit(SERVER_EVENTS.VIEWING_STOP, { userId: viewing.userId, conversationId }, held.announced),
      );
  }

  /** Fin d'appartenance (#16654) : éteint sans consulter les autres appareils. */
  closeDeparted(conversationId: string, userId: string): void {
    const sockets = [...this.bySocket.entries()].filter(([, v]) => v.userId === userId && v.held.has(conversationId));
    if (sockets.length === 0) return;
    const announced = sockets.reduce<ReadonlySet<string>>(
      (all, [, v]) => union(all, v.held.get(conversationId)?.announced ?? []),
      new Set(),
    );
    sockets.forEach(([socketId]) => this.drop(socketId, [conversationId]));
    this.emit(SERVER_EVENTS.VIEWING_STOP, { userId, conversationId }, announced);
  }

  /** Les fantômes de cette conversation dont ce lecteur est un Sang. */
  visibleTo(readerUserId: string, conversationId: string): string[] {
    const visible = [...this.bySocket.values()].filter(
      v => v.userId !== readerUserId && v.held.get(conversationId)?.readers.has(readerUserId),
    );
    return [...new Set(visible.map(v => v.userId))];
  }

  conversations(): string[] {
    return [...new Set([...this.bySocket.values()].flatMap(v => [...v.held.keys()]))];
  }

  private isHere(userId: string, conversationId: string): boolean {
    return [...this.bySocket.values()].some(v => v.userId === userId && v.held.has(conversationId));
  }

  private hold(socketId: string, userId: string, conversationId: string, held: Held): void {
    const current = this.bySocket.get(socketId)?.held ?? new Map<string, Held>();
    this.bySocket.set(socketId, { userId, held: new Map([...current, [conversationId, held]]) });
  }

  private drop(socketId: string, conversationIds: readonly string[]): void {
    const viewing = this.bySocket.get(socketId);
    if (!viewing) return;
    const remaining = new Map([...viewing.held].filter(([id]) => !conversationIds.includes(id)));
    if (remaining.size === 0) this.bySocket.delete(socketId);
    else this.bySocket.set(socketId, { ...viewing, held: remaining });
  }

  private emit(event: ViewingEventName, payload: ViewingEvent, readers: Iterable<string>): void {
    const except = [ROOMS.user(payload.userId)];
    [...readers]
      .filter(id => id !== payload.userId)
      .forEach(id => {
        try {
          this.deps.io.to(ROOMS.user(id)).except(except).emit(event, payload);
        } catch (error) {
          this.deps.onEmitError(error, event, payload.conversationId);
        }
      });
  }
}
