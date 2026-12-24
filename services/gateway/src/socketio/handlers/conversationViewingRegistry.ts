/**
 * LE REGISTRE LOCAL DES REGARDS (#8892) — les deux cartes d'instance que
 * `ConversationViewingHandler` tient pour savoir qui regarde quoi sur ce
 * processus. Extraites de ce gestionnaire pour que le budget de taille
 * (#4426) ne le contraigne pas à grandir sans extraire : ce module ne sait
 * que stocker et effacer, les décisions (annonces, rétractations, filtres)
 * restent au gestionnaire.
 */
import {
  noteViewing,
  noteViewingStopped,
  type ViewingCarrier,
} from '../viewingDeviceRegistry';

/**
 * `blockRelated` est le FILTRE D'ANNONCE de ce socket (#16752) : il gouverne
 * `viewing:start`, l'instantané et `viewing:activity` — les trois émissions qui
 * NOMMENT un lecteur — et rien d'autre. Les deux rétractations ne le lisent pas
 * (une rétractation ne se filtre pas, cf. `retract`).
 *
 * Il est lu à l'ouverture et retenu, parce que `viewing:activity` arrive toutes
 * les deux secondes (#9061) et ne doit pas relire la base à chaque pouls ; il se
 * rafraîchit par pas de `BLOCK_SET_REFRESH_MS`, sans quoi un blocage POSTÉRIEUR
 * à l'ouverture restait sans effet tant que l'écran demeurait ouvert.
 */
export type SocketViewing = {
  readonly userId: string;
  /**
   * La socket elle-même, pour écrire son registre de grappe (#23599).
   *
   * `untrack` ne reçoit qu'un `socketId` — ses deux appelants n'ont rien
   * d'autre — et il doit pourtant vider le sac de la socket, sans quoi un pair
   * la lirait encore en train de regarder ce qu'elle vient de fermer. La
   * référence vit donc avec l'entrée, et elle a exactement sa durée de vie :
   * l'entrée est retirée au départ de la socket, par ce même `untrack`.
   */
  readonly carrier: ViewingCarrier;
  readonly conversationIds: ReadonlySet<string>;
  readonly blockRelated: ReadonlySet<string>;
  /** L'instant de la dernière TENTATIVE de lecture — échouée comprise. */
  readonly blockRelatedAt: number;
};

/**
 * **LE REGISTRE DES REGARDS EST PAR PROCESSUS — et le FILTRE ne l'est pas**
 * (#21127, constat C8 de l'audit de #21081).
 *
 * Depuis #21081, les exclusions de confidentialité de ce handler portent des
 * ROOMS PERSONNELLES que chaque nœud résout chez lui : **le filtre couvre la
 * grappe entière.** Cette phrase est juste du FILTRE, et elle se relit trop
 * facilement comme « ce handler est correct en grappe ». Ces deux cartes,
 * elles, restent des `Map` d'INSTANCE.
 *
 * **PARTAGÉ DEPUIS #23599, et ces deux cartes restent.** Le registre vit
 * désormais AUSSI dans `socket.data` (`viewingDeviceRegistry`), que
 * l'adaptateur publie : `viewersOf` et `isHere` interrogent la grappe, et
 * ces cartes sont la moitié qu'une indisponibilité de Redis ne retire pas.
 * Elles décident d'ABORD, et un `unproven` rend exactement le verdict
 * d'avant ce lot — la dégradation est MONOTONE. Un SEUL site écrit les deux
 * exemplaires (`track` / `untrack`), donc leur divergence est
 * structurellement impossible.
 *
 * Ce que le défaut coûtait, et qui est fermé : l'instantané
 * `viewing:snapshot` (`alreadyHere`) omettait les lecteurs hébergés
 * ailleurs, et la sonde `setConversationViewingProbe` répondait « pas ici »
 * pour eux. **Ses importateurs sont CINQ services, pas trois** — la batterie
 * des Proches (#14147, `batteryDeps`), l'appel (`phoneCallDeps`), la
 * joignabilité (`phoneReachabilityDeps`), l'heure locale (`localTimeDeps`)
 * et le sommeil (`sleepDeps`) — et tous convergent vers un unique
 * consommateur, `batteryContextReaderOf`. Le compte de #21127 disait trois,
 * « mesuré » : il comptait des sites d'import, et il en comptait trop peu
 * (leçon 261).
 *
 * **Ce n'était PAS une fuite** — on omettait des lecteurs, on n'en révélait
 * aucun — et à UN nœud ces cartes ÉTAIENT la vérité, ce que le dépôt déploie
 * aujourd'hui (`container_name` fixe, aucun `replicas` : N = 1). Le défaut
 * était donc LATENT, et il s'ouvrait le jour où #9232 monte la seconde
 * passerelle.
 *
 * Reste local par décision mesurée : l'énumération des conversations
 * CANDIDATES d'`emitRoomSnapshots` (**#23692**, raison écrite sur place).
 *
 * > « Un invariant annoncé plus fort qu'il n'est vaut moins que pas
 * > d'invariant » (#16800). Ce commentaire a existé pour que la phrase de
 * > #21081 ne couvre pas, par contagion, ce qu'elle ne disait pas — et c'est
 * > par lui que ce lot a trouvé son travail.
 */
export class LocalViewingRegistry {
  private readonly bySocket = new Map<string, SocketViewing>();
  private readonly byConversation = new Map<string, Map<string, Set<string>>>();

  constructor(private readonly now: () => number) {}

  get(socketId: string): SocketViewing | undefined {
    return this.bySocket.get(socketId);
  }

  /** Les conversations que cette socket tient ouvertes dans CE registre, dans l'ordre d'ouverture. */
  heldLocally(socketId: string): string[] {
    return [...(this.bySocket.get(socketId)?.conversationIds ?? [])];
  }

  /** Toutes les conversations ayant au moins un lecteur local. */
  conversationIds(): string[] {
    return [...this.byConversation.keys()];
  }

  /** Les comptes qui regardent cette conversation sur ce nœud. */
  viewersLocally(conversationId: string): string[] {
    return [...(this.byConversation.get(conversationId)?.keys() ?? [])];
  }

  /** Les sockets locales de ce compte qui regardent cette conversation. */
  socketIdsFor(conversationId: string, userId: string): string[] {
    return [...(this.byConversation.get(conversationId)?.get(userId) ?? [])];
  }

  /** Ce que CE PROCESSUS sait — la moitié qu'aucune panne de Redis ne retire. */
  isHereLocally(userId: string, conversationId: string): boolean {
    return (this.byConversation.get(conversationId)?.get(userId)?.size ?? 0) > 0;
  }

  /**
   * Remplace le filtre retenu d'un socket après une relecture (#16752).
   * L'horloge avance sur toute TENTATIVE, réussie ou non : une base en
   * difficulté est interrogée une fois par minute, pas à chaque pouls.
   */
  refreshBlockRelated(socketId: string, blockRelated: ReadonlySet<string>): void {
    const current = this.bySocket.get(socketId);
    if (current) this.bySocket.set(socketId, { ...current, blockRelated, blockRelatedAt: this.now() });
  }

  track(socket: ViewingCarrier, userId: string, conversationId: string, blockRelated: ReadonlySet<string>): void {
    const socketId = socket.id;
    const current = this.bySocket.get(socketId)?.conversationIds ?? new Set<string>();
    this.bySocket.set(socketId, {
      userId,
      carrier: socket,
      conversationIds: new Set([...current, conversationId]),
      blockRelated,
      blockRelatedAt: this.now(),
    });
    // LE SEUL SITE QUI ÉCRIVE LE REGISTRE DE GRAPPE (#23599) — comme `untrack`
    // est le seul qui l'efface. Deux exemplaires du même savoir dans un dépôt
    // dont la règle est « UNE source de vérité », et c'est délibéré : la carte
    // d'instance est le seul des deux qu'une indisponibilité de Redis ne
    // retire pas. Ce qui rend la dualité tenable est qu'un seul site écrit les
    // deux, donc leur divergence est structurellement impossible.
    noteViewing(socket, conversationId);
    const users = this.byConversation.get(conversationId) ?? new Map<string, Set<string>>();
    users.set(userId, new Set([...(users.get(userId) ?? []), socketId]));
    this.byConversation.set(conversationId, users);
  }

  untrack(socketId: string, conversationIds: readonly string[]): void {
    const viewing = this.bySocket.get(socketId);
    if (!viewing) return;
    noteViewingStopped(viewing.carrier, conversationIds);
    conversationIds.forEach(conversationId => this.untrackIndex(conversationId, viewing.userId, socketId));
    const remaining = [...viewing.conversationIds].filter(id => !conversationIds.includes(id));
    if (remaining.length === 0) {
      this.bySocket.delete(socketId);
      return;
    }
    this.bySocket.set(socketId, { ...viewing, conversationIds: new Set(remaining) });
  }

  private untrackIndex(conversationId: string, userId: string, socketId: string): void {
    const users = this.byConversation.get(conversationId);
    const sockets = [...(users?.get(userId) ?? [])].filter(id => id !== socketId);
    if (!users) return;
    if (sockets.length > 0) users.set(userId, new Set(sockets));
    else users.delete(userId);
    if (users.size === 0) this.byConversation.delete(conversationId);
  }
}
