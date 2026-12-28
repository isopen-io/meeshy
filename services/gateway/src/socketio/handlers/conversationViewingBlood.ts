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
 * LA LOI DES ANNONCES, tenue par (sujet, conversation) et non par socket — le
 * point « ici » est un signal par COMPTE, quel que soit l'appareil :
 *
 * - `readers` : les Sangs du sujet à la dernière relecture ; l'activité ne part
 *   qu'à eux. Ils sont relus à l'ouverture, puis au pas de rafraîchissement du
 *   filtre d'annonce (#16752), jamais à chaque pouls.
 * - `announced` : ceux qui ont EFFECTIVEMENT reçu l'arrivée. À chaque relecture,
 *   ceux qui ne sont plus Sangs reçoivent le départ et en sortent ; les Sangs
 *   qui ne l'ont pas reçue la reçoivent. Une relecture qui tombe rend personne :
 *   le point s'éteint chez tous, et la relecture suivante le rallume.
 * - Le départ du sujet atteint tout `announced` : une rétractation ne se filtre
 *   pas (même arbitrage que `retract`).
 * - Un Sang qui quitte la conversation (`forgetReader`) ne reçoit plus rien.
 * - Un lecteur ne se voit nommer un fantôme que si le lien est TOUJOURS tenu au
 *   moment où on le nomme (`visibleTo`, une lecture groupée) : `readers` peut
 *   dater d'une minute, un instantané ne le croit pas sur parole.
 *
 * Il sert DEUX signaux de même audience, sous des noms qu'il reçoit (`events`) :
 * « est dans la conversation » et « épie la conversation » (#26256). Chacun a son
 * instance ; aucun état n'est partagé.
 */
import { ROOMS, type SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { ViewingEvent } from '@meeshy/shared/types/socketio-events';
import type { ServerEmitTarget } from '../serverEmit';
import { MAX_VIEWED_CONVERSATIONS } from './conversationViewingLimits';

type ViewingEventName =
  | typeof SERVER_EVENTS.VIEWING_START
  | typeof SERVER_EVENTS.VIEWING_STOP
  | typeof SERVER_EVENTS.VIEWING_ACTIVITY
  | typeof SERVER_EVENTS.PEEKING_START
  | typeof SERVER_EVENTS.PEEKING_STOP;

export type BloodViewingDeps = {
  readonly io: { to(room: string): { except(rooms: string[]): ServerEmitTarget } };
  readonly readersOf: (userId: string, conversationId: string) => Promise<ReadonlySet<string>>;
  /** Parmi ces fantômes, ceux qui sont du Sang de ce lecteur ; FERMÉ : une lecture qui tombe rend personne. */
  readonly bondedTo: (readerUserId: string, ghostUserIds: readonly string[]) => Promise<ReadonlySet<string>>;
  readonly now: () => number;
  readonly refreshMs: number;
  /** Le pas minimal entre deux relais d'activité d'un compte, tous appareils confondus ; aucun par défaut. */
  readonly relayMs?: number;
  readonly events: { readonly start: ViewingEventName; readonly stop: ViewingEventName; readonly activity: ViewingEventName };
  readonly onEmitError: (error: unknown, event: ViewingEventName, conversationId: string) => void;
};

type Announcement = {
  readonly readers: ReadonlySet<string>;
  readonly announced: ReadonlySet<string>;
  readonly at: number;
  readonly relayedAt: number;
};

type Holder = { readonly userId: string; readonly conversationIds: ReadonlySet<string> };

const minus = (a: Iterable<string>, b: ReadonlySet<string>): string[] => [...a].filter(id => !b.has(id));

export class BloodViewings {
  private readonly bySocket = new Map<string, Holder>();
  private readonly byConversation = new Map<string, Map<string, Announcement>>();

  constructor(private readonly deps: BloodViewingDeps) {}

  holds(socketId: string, conversationId?: string): boolean {
    const held = this.bySocket.get(socketId)?.conversationIds;
    if (!held) return false;
    return conversationId === undefined || held.has(conversationId);
  }

  heldBy(socketId: string): readonly string[] {
    return [...(this.bySocket.get(socketId)?.conversationIds ?? [])];
  }

  /** Les sockets locales de ce compte qui regardent cette conversation dans CE registre. */
  socketIdsFor(conversationId: string, userId: string): string[] {
    return [...this.bySocket.entries()]
      .filter(([, holder]) => holder.userId === userId && holder.conversationIds.has(conversationId))
      .map(([socketId]) => socketId);
  }

  async open(socketId: string, userId: string, conversationId: string): Promise<void> {
    const before = [...(this.bySocket.get(socketId)?.conversationIds ?? [])];
    if (!before.includes(conversationId)) {
      this.close(socketId, before.slice(0, Math.max(0, before.length - MAX_VIEWED_CONVERSATIONS + 1)));
    }
    const readers = await this.deps.readersOf(userId, conversationId);
    const current = this.bySocket.get(socketId)?.conversationIds ?? new Set<string>();
    this.bySocket.set(socketId, { userId, conversationIds: new Set([...current, conversationId]) });
    this.settle(userId, conversationId, readers);
  }

  async activity(socketId: string, conversationId: string, focus: { readonly focus?: true }): Promise<void> {
    const userId = this.bySocket.get(socketId)?.userId;
    const held = userId === undefined ? undefined : this.announcement(userId, conversationId);
    if (userId === undefined || !held || !this.holds(socketId, conversationId)) return;
    if (this.deps.now() - held.at >= this.deps.refreshMs) {
      const readers = await this.deps.readersOf(userId, conversationId);
      if (!this.holds(socketId, conversationId)) return;
      this.settle(userId, conversationId, readers);
    }
    const current = this.announcement(userId, conversationId);
    if (!current || this.deps.now() - current.relayedAt < (this.deps.relayMs ?? 0)) return;
    this.byConversation.get(conversationId)?.set(userId, { ...current, relayedAt: this.deps.now() });
    this.emit(this.deps.events.activity, { userId, conversationId, ...focus }, current.readers);
  }

  /** Ferme ces conversations (toutes sans liste) ; le départ part si plus aucun appareil local du sujet ne regarde. */
  close(socketId: string, conversationIds?: readonly string[]): void {
    const holder = this.bySocket.get(socketId);
    if (!holder) return;
    const leaving = [...holder.conversationIds].filter(id => !conversationIds || conversationIds.includes(id));
    if (leaving.length === 0) return;
    this.drop(socketId, leaving);
    leaving.filter(id => !this.isHere(holder.userId, id)).forEach(id => this.retire(holder.userId, id));
  }

  /** Fin d'appartenance du SUJET (#16654) : éteint sans consulter les autres appareils. */
  closeDeparted(conversationId: string, userId: string): void {
    [...this.bySocket.entries()]
      .filter(([, holder]) => holder.userId === userId && holder.conversationIds.has(conversationId))
      .forEach(([socketId]) => this.drop(socketId, [conversationId]));
    this.retire(userId, conversationId);
  }

  /** Fin d'appartenance d'un LECTEUR : il ne reçoit plus rien d'aucun fantôme de cette conversation. */
  forgetReader(conversationId: string, readerUserId: string): void {
    const ghosts = this.byConversation.get(conversationId);
    if (!ghosts) return;
    const gone = new Set([readerUserId]);
    ghosts.forEach((held, userId) =>
      ghosts.set(userId, { ...held, readers: new Set(minus(held.readers, gone)), announced: new Set(minus(held.announced, gone)) }),
    );
  }

  /**
   * Les fantômes que ce lecteur peut lire, par conversation : ceux dont il est
   * un Sang à la dernière relecture ET dont le lien tient encore maintenant —
   * une lecture groupée, et aucune quand il n'y a pas de candidat.
   */
  async visibleTo(readerUserId: string, conversationIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>> {
    const candidates = new Map(conversationIds.map(id => [id, this.candidatesFor(readerUserId, id)]));
    const all = [...new Set([...candidates.values()].flat())];
    if (all.length === 0) return new Map();
    const bonded = await this.deps.bondedTo(readerUserId, all);
    return new Map([...candidates].map(([id, ghosts]) => [id, ghosts.filter(ghost => bonded.has(ghost))]));
  }

  conversations(): string[] {
    return [...this.byConversation.keys()];
  }

  private candidatesFor(readerUserId: string, conversationId: string): string[] {
    const ghosts = [...(this.byConversation.get(conversationId) ?? new Map<string, Announcement>())];
    return ghosts.filter(([userId, held]) => userId !== readerUserId && held.readers.has(readerUserId)).map(([userId]) => userId);
  }

  /** Une relecture des Sangs : départ à qui ne l'est plus, arrivée à qui ne l'a pas reçue. */
  private settle(userId: string, conversationId: string, readers: ReadonlySet<string>): void {
    const before = this.announcement(userId, conversationId);
    const announced = before?.announced ?? new Set<string>();
    this.emit(this.deps.events.stop, { userId, conversationId }, minus(announced, readers));
    const delivered = this.emit(this.deps.events.start, { userId, conversationId }, minus(readers, announced));
    const kept = [...announced].filter(id => readers.has(id));
    const ghosts = this.byConversation.get(conversationId) ?? new Map<string, Announcement>();
    ghosts.set(userId, { readers, announced: new Set([...kept, ...delivered]), at: this.deps.now(), relayedAt: before?.relayedAt ?? this.deps.now() });
    this.byConversation.set(conversationId, ghosts);
  }

  private retire(userId: string, conversationId: string): void {
    const ghosts = this.byConversation.get(conversationId);
    const held = ghosts?.get(userId);
    if (!ghosts || !held) return;
    ghosts.delete(userId);
    if (ghosts.size === 0) this.byConversation.delete(conversationId);
    this.emit(this.deps.events.stop, { userId, conversationId }, held.announced);
  }

  private announcement(userId: string, conversationId: string): Announcement | undefined {
    return this.byConversation.get(conversationId)?.get(userId);
  }

  /** Un appareil local de ce compte tient-il cette conversation dans CE registre ? */
  isHere(userId: string, conversationId: string): boolean {
    return [...this.bySocket.values()].some(holder => holder.userId === userId && holder.conversationIds.has(conversationId));
  }

  private drop(socketId: string, conversationIds: readonly string[]): void {
    const holder = this.bySocket.get(socketId);
    if (!holder) return;
    const remaining = [...holder.conversationIds].filter(id => !conversationIds.includes(id));
    if (remaining.length === 0) this.bySocket.delete(socketId);
    else this.bySocket.set(socketId, { ...holder, conversationIds: new Set(remaining) });
  }

  /** Rend ceux qui ont EFFECTIVEMENT reçu l'événement : une émission qui lève ne compte pas comme annoncée. */
  private emit(event: ViewingEventName, payload: ViewingEvent, readers: Iterable<string>): string[] {
    const except = [ROOMS.user(payload.userId)];
    return [...readers]
      .filter(id => id !== payload.userId)
      .flatMap(id => {
        try {
          this.deps.io.to(ROOMS.user(id)).except(except).emit(event, payload);
          return [id];
        } catch (error) {
          this.deps.onEmitError(error, event, payload.conversationId);
          return [];
        }
      });
  }
}
