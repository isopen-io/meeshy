/**
 * QUI A REFUSÉ UN APPEL DE GROUPE QUI CONTINUE (#26465).
 *
 * Un refus de groupe n'écrit rien : l'appel sonne toujours pour les autres. À
 * l'échéance de la sonnerie, la personne qui avait touché « Refuser » passait
 * donc pour absente et recevait « appel manqué ». On retient son refus le temps
 * que la sonnerie se solde, en mémoire : au pire (redémarrage, autre nœud), elle
 * reçoit la notification qu'elle recevait déjà.
 */
export const GROUP_DECLINE_TTL_MS = 600_000;
export const GROUP_DECLINE_CAPACITY = 10_000;

export class GroupDeclines {
  /** `appel:personne` → instant du refus, du plus ancien au plus récent. */
  private readonly declinedAt = new Map<string, number>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly capacity: number = GROUP_DECLINE_CAPACITY
  ) {}

  note(callId: string, userId: string): void {
    const key = `${callId}:${userId}`;
    this.declinedAt.delete(key);
    this.declinedAt.set(key, this.now());
    this.evict();
  }

  has(callId: string, userId: string): boolean {
    const at = this.declinedAt.get(`${callId}:${userId}`);
    return at !== undefined && this.isFresh(at);
  }

  /** On la fait sonner de nouveau : son refus d'avant ne répond pas à cette sonnerie. */
  forget(callId: string, userId: string): void {
    this.declinedAt.delete(`${callId}:${userId}`);
  }

  get size(): number {
    return this.declinedAt.size;
  }

  private isFresh(at: number): boolean {
    return this.now() - at < GROUP_DECLINE_TTL_MS;
  }

  private evict(): void {
    for (const [key, at] of this.declinedAt) {
      if (this.isFresh(at) && this.declinedAt.size <= this.capacity) return;
      this.declinedAt.delete(key);
    }
  }
}

/**
 * Un départ de groupe est un REFUS quand le client le dit (`rejected`) depuis
 * une ligne qui n'a jamais décroché : iOS et le web rejoignent la room dès la
 * SONNERIE (#24453, #24484), donc leur refus passe par le départ et non par le
 * refus avant jointure. Même lecture que l'appelé qui refuse un appel à deux
 * (`calleeWhoRefused`, #25502) : une ligne qui porte `answeredAt` a décroché,
 * et l'initiateur ne refuse pas son propre appel.
 */
export const leaveIsRefusal = (
  reason: string | undefined,
  leaverLine: { readonly role?: string | null; readonly answeredAt?: Date | null } | null | undefined
): boolean => reason === 'rejected' && !!leaverLine && leaverLine.role !== 'initiator' && !leaverLine.answeredAt;
