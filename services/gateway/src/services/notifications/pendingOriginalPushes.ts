/**
 * Les envois d'origine en vol (#14274), extraits de `NotificationService`
 * (déjà au-delà de la limite de taille : on n'y ajoute pas un registre).
 *
 * Le push d'origine part sans être attendu : un retrait juste après la
 * création lisait `delivery.pushSent: false` et laissait la bannière sur
 * l'écran verrouillé, ou révoquait avant l'arrivée de la bannière. Chaque
 * création inscrit donc son envoi ici, dès la ligne écrite et avant la
 * construction de la charge. La promesse se résout `true` si au moins un
 * appareil a reçu le push, `false` sinon, et jamais en rejet. Une révocation
 * doit CAPTURER la promesse synchroniquement, avant la première attente qui
 * suit la lecture de `pushSent` (suppression, boucle d'émission, mise à
 * jour) : capturer à l'enfilement, après ces attentes, ne trouve plus
 * l'entrée si l'envoi s'est soldé entre-temps, et la lecture périmée
 * `pushSent: false` fait perdre la révocation. Sans relecture en base (la
 * ligne est déjà supprimée).
 *
 * Les producteurs hors de ce service (famille `retract*`) lisent `pushSent`
 * eux-mêmes, puis n'appellent l'annonce qu'après leurs attentes : aucune
 * capture prise dans le service ne peut précéder leur lecture. L'issue
 * soldée est donc RETENUE un court instant (`SETTLED_RETENTION_MS`) : une
 * capture tardive retrouve la promesse déjà résolue et force `pushSent`
 * depuis son issue, au lieu de conserver la lecture périmée. La rétention
 * est bornée et purgée paresseusement — passé son délai, la garde
 * `pushSent` de la ligne décide, comme pour un retrait servi par une autre
 * passerelle.
 *
 * Registre par instance : un retrait servi par une autre passerelle ne voit
 * pas l'envoi en vol et retombe sur la garde `pushSent` de la ligne.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { notificationLogger } from '../../utils/logger-enhanced';
import { mergeNotificationDelivery } from '../../jobs/notification-delivery';
import { pushReachedADevice } from './reproducedNotificationPush';
import { pushedUnreadBanners } from './readElsewhereSync';
import type { RetractedNotification } from './retractedNotifications';

/** Règlement de l'envoi inscrit : `true` si un appareil l'a reçu, `false` sinon. */
export type OriginalPushSettle = (delivered: boolean) => void;

/** Promesses d'envois d'origine capturées avant la première attente d'un retrait. */
export type CapturedOriginalPushes = ReadonlyMap<string, Promise<boolean>>;

type PendingEntry = {
  readonly promise: Promise<boolean>;
  readonly userId: string;
  readonly conversationId: string | undefined;
  readonly type: string | undefined;
};

type SettledEntry = {
  readonly promise: Promise<boolean>;
  readonly settledAt: number;
};

/**
 * Durée de rétention d'une issue soldée. Les lectures des producteurs
 * externes, la suppression et l'annonce sont des allers-retours locaux de
 * base : une minute couvre largement l'intervalle lecture → annonce, sans
 * retenir durablement les envois jamais retirés.
 */
export const SETTLED_ORIGINAL_PUSH_RETENTION_MS = 60_000;

export class PendingOriginalPushes {
  private readonly entries = new Map<string, PendingEntry>();
  private readonly settled = new Map<string, SettledEntry>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Purge paresseuse : les issues expirées sortent à la prochaine opération. */
  private pruneSettled(): void {
    const at = this.now();
    for (const [id, entry] of this.settled) {
      if (at - entry.settledAt >= SETTLED_ORIGINAL_PUSH_RETENTION_MS) this.settled.delete(id);
    }
  }

  /** L'envoi en vol, sinon l'issue soldée encore retenue — jamais une lecture périmée. */
  private promiseFor(notificationId: string): Promise<boolean> | undefined {
    return this.entries.get(notificationId)?.promise ?? this.settled.get(notificationId)?.promise;
  }

  /**
   * Inscrit l'envoi d'une ligne fraîchement créée, avant socket et charge
   * push : un retrait servi entre la création et l'appel `sendToUser` doit
   * déjà voir l'envoi en vol. Rend le règlement, ou `undefined` sans id
   * exploitable. Inscrit même sans service push encore branché : le bloc
   * push lit `this.pushService` plus tard, un branchement entre les deux ne
   * doit pas perdre la trace.
   */
  track(
    notificationId: string,
    userId: string,
    conversationId: string | undefined,
    type: string | undefined,
  ): OriginalPushSettle | undefined {
    if (typeof notificationId !== 'string' || notificationId === '') return undefined;
    this.pruneSettled();
    // Une nouvelle inscription remplace toute issue retenue pour le même id.
    this.settled.delete(notificationId);
    let resolvePending!: (delivered: boolean) => void;
    const promise = new Promise<boolean>((resolve) => { resolvePending = resolve; });
    const entry = { promise, userId, conversationId, type };
    this.entries.set(notificationId, entry);
    let settled = false;
    return (delivered: boolean) => {
      if (settled) return;
      settled = true;
      if (this.entries.get(notificationId) === entry) this.entries.delete(notificationId);
      // Retenu, pas effacé : une capture prise après le règlement (lecture
      // d'un producteur externe, puis annonce) doit encore voir l'issue.
      this.settled.set(notificationId, { promise, settledAt: this.now() });
      resolvePending(delivered);
    };
  }

  /**
   * Les bannières d'une conversation dont l'envoi d'origine est encore en
   * vol : `pushedUnreadBanners` filtre `delivery.pushSent: true` en base,
   * donc une création suivie d'une lecture immédiate ne lui montre rien.
   * `pushSent: false` est un placeholder : la révocation attend la promesse
   * et force le champ depuis son issue.
   */
  bannersFor(userId: string, conversationId: string): RetractedNotification[] {
    const banners: RetractedNotification[] = [];
    for (const [id, entry] of this.entries) {
      if (entry.userId === userId && entry.conversationId === conversationId) {
        banners.push({ id, userId, conversationId, type: entry.type ?? null, pushSent: false });
      }
    }
    return banners;
  }

  /**
   * Capture les envois des lignes retirées. À appeler SYNCHRONIQUEMENT,
   * dès que `pushSent` a été lu et avant toute attente : une capture
   * tardive ne retrouve qu'une issue encore retenue, et conserve la
   * lecture périmée passé la rétention. En vol comme soldée, la promesse
   * est la même — `resolveRevoked` attend l'une, lit l'autre.
   */
  capture(revoked: readonly RetractedNotification[]): CapturedOriginalPushes {
    this.pruneSettled();
    const pending = new Map<string, Promise<boolean>>();
    for (const row of revoked) {
      const promise = this.promiseFor(row.id);
      if (promise) pending.set(row.id, promise);
    }
    return pending;
  }

  /** Capture l'envoi d'une ligne désignée par son seul id, avant sa relecture. */
  captureById(notificationId: string): CapturedOriginalPushes {
    this.pruneSettled();
    const promise = this.promiseFor(notificationId);
    return promise ? new Map([[notificationId, promise]]) : new Map();
  }

  /**
   * Force `pushSent` depuis l'issue des envois capturés ; sans entrée
   * capturée, le `pushSent` reçu est conservé tel quel.
   */
  async resolveRevoked(
    revoked: readonly RetractedNotification[],
    pending: CapturedOriginalPushes,
  ): Promise<RetractedNotification[]> {
    if (pending.size === 0) return [...revoked];
    const outcomes = await Promise.all(
      revoked.map((row) => pending.get(row.id) ?? Promise.resolve(row.pushSent)),
    );
    return revoked.map((row, index) =>
      pending.has(row.id) ? { ...row, pushSent: outcomes[index] ?? false } : row,
    );
  }
}

/**
 * Les bannières d'une conversation à révoquer lors d'une lecture : celles
 * déjà poussées en base, plus celles dont l'envoi d'origine est encore en
 * vol. La capture des envois en vol précède la première attente — un push
 * soldé pendant la lecture en base ou pendant la mise à jour de lecture
 * sortirait du registre avant l'enfilement, et la lecture `pushSent: true`
 * ne l'a pas encore vu. La capture voyage avec les bannières, jusqu'à la
 * révocation, sans être reprise après ces attentes.
 */
export async function conversationBannersToRevoke(
  prisma: PrismaClient,
  pending: PendingOriginalPushes,
  userId: string,
  conversationId: string,
): Promise<{ readonly banners: RetractedNotification[]; readonly pending: CapturedOriginalPushes }> {
  const pendingBanners = pending.bannersFor(userId, conversationId);
  const captured = pending.capture(pendingBanners);
  const dbBanners = await pushedUnreadBanners(prisma, { userId, conversationId });
  const dbIds = new Set(dbBanners.map((banner) => banner.id));
  return {
    banners: [...dbBanners, ...pendingBanners.filter((banner) => !dbIds.has(banner.id))],
    pending: captured,
  };
}

/**
 * GW7 — `delivery.pushSent` : flippé dès qu'AU MOINS un appareil a reçu le
 * push. Site unique, partagé par la création et par le remplacement d'une
 * notification réécrite : c'est ce booléen que la RÉVOCATION lit pour savoir
 * s'il y a une bannière à retirer, et il serait faux si un seul des deux
 * chemins de push le posait.
 */
export async function markPushDelivered(
  prisma: Pick<PrismaClient, '$runCommandRaw'>,
  notificationId: string,
  results: unknown,
): Promise<void> {
  if (!pushReachedADevice(results)) return;
  try {
    // Une fusion atomique, jamais une relecture suivie d'une réécriture : le résumé par e-mail écrit le même objet (#26478).
    await mergeNotificationDelivery(prisma, [notificationId], { pushSent: true });
  } catch (error) {
    notificationLogger.error('pushSent flip failed', { error, notificationId });
  }
}
