/**
 * L'annonce d'une notification réécrite (#18910) — extraite de
 * `NotificationService` (déjà au-delà du budget de taille : on n'y ajoute
 * pas une responsabilité, on en sort une). Le service ne garde que la
 * couture : `announceNotificationsReproduced` délègue ici avec ses
 * dépendances fermées sur `this`, comme `fanoutDependencies()` et
 * `builderDependencies()`. Le comportement est inchangé, y compris
 * l'ordre #14274 : la capture des envois d'origine précède toute attente,
 * et le repli de révocation attend leur issue.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type {
  Notification,
  NotificationType,
} from '@meeshy/shared/types/notification';
import type { NotificationPreference as NotifPrefs } from '@meeshy/shared/types/preferences';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { notificationString } from '@meeshy/shared/utils/notification-strings';
import { sliceCodePoints } from '@meeshy/shared/utils/text-truncate';
import { SequenceService } from '../SequenceService';
import { PushNotificationService } from '../PushNotificationService';
import { emitWithSeq } from '../../socketio/utils/emitWithSeq';
import type { ServerEmitIOWithRooms } from '../../socketio/serverEmit';
import { settleWithConcurrency } from '../../utils/settle-with-concurrency';
import { notificationLogger } from '../../utils/logger-enhanced';
import { truncateByCodePoints } from '../../utils/truncate-text';
import { conversationUnreadOf } from './conversationUnreadBadge';
import { accountDeviceLane, BULK_DEVICE_LANE, type DeviceWorkQueue } from './deviceWorkLanes';
import { NOTIFICATION_FANOUT_CONCURRENCY } from './notificationFanOutBudget';
import { PendingOriginalPushes, markPushDelivered, type CapturedOriginalPushes } from './pendingOriginalPushes';
import { sendNotificationRevocationPushes } from './notificationRevocationPush';
import { pushReachedADevice, reproducedPushData, staleBannerOf } from './reproducedNotificationPush';
import { reproducedPushAudience } from './reproducedPushAudience';
import { buildPushHeader, pushCategoryForNotificationType, pushThreadFields } from './push-header';
import { bannerTextsWithoutActorName, pushActorOfRow } from './senderIdentityPushFields';
import type { RetractedNotification } from './retractedNotifications';

/**
 * Ce qu'il faut pour remplacer une bannière réécrite : la ligne RELUE (seule
 * source du texte d'après), le cadrage déjà composé pour le socket (bannière et
 * toast in-app disent la même chose), et la bannière d'avant (`stale`), révoquée
 * en REPLI si le remplacement n'atteint aucun appareil.
 */
export type ReproducedNotificationPush = {
  readonly row: Record<string, unknown>;
  readonly title: string;
  readonly subtitle?: string;
  readonly stale: RetractedNotification;
  /** Envois d'origine capturés dès la construction de `stale`, avant toute attente (#14274). */
  readonly pending: CapturedOriginalPushes;
};

/** Ce que l'annonce emprunte à l'instance — fermé sur `this` à chaque appel. */
export type ReproducedAnnouncementDependencies = {
  readonly prisma: PrismaClient;
  readonly io: ServerEmitIOWithRooms | undefined;
  readonly sequenceService: SequenceService;
  readonly pushService: PushNotificationService | undefined;
  readonly pendingOriginalPushes: PendingOriginalPushes;
  readonly deviceWork: DeviceWorkQueue;
  readonly formatNotification: (raw: unknown) => Notification;
  readonly mutedConversationOf: (userId: string, type: NotificationType) => (conversationId: string) => Promise<boolean>;
  readonly loadNotificationPrefs: (userId: string) => Promise<NotifPrefs | null>;
  readonly resolveRecipientLang: (userId: string) => Promise<string>;
  readonly emitBestEffort: (event: string, userId: string, emit: () => void | Promise<void>) => Promise<void>;
  readonly emitCountsUpdate: (userId: string) => Promise<void>;
  readonly revokeDeliveredPushes: (
    revoked: readonly RetractedNotification[],
    lane: string,
    pending: CapturedOriginalPushes,
  ) => void;
};

/**
 * ANNULE puis REPRODUIT des notifications dont le texte vient d'être réécrit
 * par une édition du contenu qu'elles annoncent.
 *
 * Le jumeau d'`announceNotificationsRetracted`, et c'est ici que le geste
 * demandé — « annuler la notification envoyée ET reproduire une notification
 * de la mise à jour » — devient littéral sur le fil : pour chaque ligne, un
 * `notification:deleted` puis un `notification:new` portant le texte
 * D'APRÈS. Le couple est employé faute d'un événement « modifiée » : il n'en
 * existe pas dans le contrat client, et en introduire un demanderait de le
 * câbler sur web, iOS et Android avant que quoi que ce soit ne s'affiche.
 * Ces deux verbes-là, les clients les traitent déjà.
 *
 * La ligne est RELUE plutôt que reçue en paramètre : l'appelant a écrit un
 * `metadata`/`context` partiel, alors que la charge socket doit être celle
 * que `formatNotification` produit à la création — même forme, mêmes clés,
 * même cadrage `title`/`subtitle`. Une charge reconstruite au point d'appel
 * divergerait de celle du chemin nominal, et c'est cette divergence-là que
 * les clients verraient.
 *
 * `notification:counts` est émis UNE fois par destinataire, comme pour le
 * retrait. Le total ne change pourtant pas — la reproduction ne crée ni ne
 * détruit de ligne, et n'altère pas `isRead` : c'est le `notification:deleted`
 * intermédiaire qui l'exige, puisqu'un client qui décrémente son badge en le
 * recevant doit pouvoir se recaler.
 *
 * SUR L'APPAREIL, UN seul push : le NOMINAL portant le texte d'après, qui
 * nomme lui-même la bannière qu'il annule (`replacesNotificationId`,
 * `reproducedPushData`). Une révocation silencieuse séparée n'avait aucun
 * ordre garanti par APNs — livrée après, elle effaçait la version d'après ;
 * jamais livrée (app tuée), elle laissait celle d'avant à côté. Elle ne part
 * plus que pour une ligne DISPARUE, ou en repli d'un remplacement qui n'a
 * atteint aucun appareil (`pushReproducedNotifications`). Les trois éditions
 * y passent : message, post et commentaire.
 */
export async function announceNotificationsReproduced(
  deps: ReproducedAnnouncementDependencies,
  reproduced: readonly { readonly id: string; readonly userId: string }[]
): Promise<void> {
  if (!deps.io || reproduced.length === 0) return;

  const affectedUserIds = new Set<string>();
  const revoked: RetractedNotification[] = [];
  const revokedPending = new Map<string, Promise<boolean>>();
  const replacements: ReproducedNotificationPush[] = [];

  for (const { id, userId } of reproduced) {
    affectedUserIds.add(userId);

    // Capture AVANT toute attente : la relecture et l'émission peuvent
    // solder l'envoi d'origine, et la ligne relue porte alors encore un
    // `pushSent` périmé (#14274).
    const stalePending = deps.pendingOriginalPushes.captureById(id);
    const row = await deps.prisma.notification.findUnique({ where: { id } }).catch(() => null);
    // Retirée entre la réécriture et l'annonce : le `notification:deleted`
    // reste dû — la ligne n'existe effectivement plus — mais il n'y a rien à
    // reproduire.
    await deps.emitBestEffort(SERVER_EVENTS.NOTIFICATION_DELETED, userId, () => {
      deps.io!.to(ROOMS.user(userId)).emit(SERVER_EVENTS.NOTIFICATION_DELETED, { notificationId: id });
    });
    // La bannière déjà livrée porte le texte D'AVANT. Ligne disparue : rien ne
    // la remplacera, la révocation part. Ligne présente : le remplacement
    // l'annule lui-même, la révocation n'en est que le repli.
    const stale = staleBannerOf(id, userId, row);
    if (!row) {
      revoked.push(stale);
      for (const [pendingId, promise] of stalePending) revokedPending.set(pendingId, promise);
      continue;
    }

    const formatted = deps.formatNotification(row);
    const { title, subtitle } = buildPushHeader({
      type: row.type,
      customTitle: row.title ?? undefined,
      actor: (row.actor ?? undefined) as any,
      context: {
        conversationType: (row.context as any)?.conversationType,
        conversationTitle: (row.context as any)?.conversationTitle,
      },
    });
    const socketPayload = {
      ...formatted,
      title,
      subtitle: (row.subtitle && row.subtitle.trim() !== '')
        ? sliceCodePoints(row.subtitle.trim(), 120)
        : subtitle,
    };

    await deps.emitBestEffort(SERVER_EVENTS.NOTIFICATION_NEW, userId, () =>
      emitWithSeq(
        deps.io!,
        deps.sequenceService,
        userId,
        SERVER_EVENTS.NOTIFICATION_NEW,
        socketPayload
      )
    );

    // Envoi d'origine encore en vol : la ligne relue ne sait pas encore
    // si une bannière est partie (`pushSent` périmé) — l'audience jugée
    // ici répondrait `none` et abandonnerait le texte d'avant. La décision
    // est différée à l'étape en file, qui attend la capture avant de
    // relire la ligne (#14274).
    if (stalePending.size > 0) {
      replacements.push({ row, title, subtitle: socketPayload.subtitle, stale, pending: stalePending });
      continue;
    }
    const audience = await reproducedPushAudience(row, deps.mutedConversationOf(userId, row.type as NotificationType));
    if (audience === 'replace') replacements.push({ row, title, subtitle: socketPayload.subtitle, stale, pending: stalePending });
    if (audience === 'revoke') {
      revoked.push(stale);
      for (const [pendingId, promise] of stalePending) revokedPending.set(pendingId, promise);
    }
  }

  deps.revokeDeliveredPushes(revoked, BULK_DEVICE_LANE, revokedPending);
  deps.deviceWork.schedule(() => pushReproducedNotifications(deps, replacements));

  await settleWithConcurrency([...affectedUserIds], NOTIFICATION_FANOUT_CONCURRENCY, (userId) => deps.emitCountsUpdate(userId));
}

/**
 * Le push NOMINAL d'une notification réécrite — « annuler la notification
 * envoyée ET envoyer la nouvelle version », la moitié APPAREIL de ce que le
 * socket vient de faire pour les clients présents.
 *
 * Du CONTENU, donc le chemin nominal : ni `silent`, ni `bypassDnd` — il se
 * soumet à DND, à `pushEnabled` et aux préférences de livraison comme un
 * contenu neuf. Quand il n'atteint AUCUN appareil (bloqué, sans jeton, en
 * panne), la bannière d'avant resterait avec son texte périmé : la révocation
 * de CONTRÔLE part alors en repli, APRÈS lui — il n'a rien posé qu'elle
 * puisse effacer.
 *
 * Jamais attendu par l'appelant : l'édition d'un post réécrit une audience
 * entière par lots de 200, et le geste qui l'a demandée ne doit pas payer
 * APNs. La file `bulk` parcourt l'audience en série (pic d'un envoi) et
 * confie chaque remplacement à la file du COMPTE destinataire, celle de sa
 * révocation de lecture (#19211) : une lecture enfilée pendant l'envoi part
 * APRÈS lui, et retire la bannière qu'il vient de poser. Un envoi qui lève
 * n'emporte pas les suivants.
 */
async function pushReproducedNotifications(
  deps: ReproducedAnnouncementDependencies,
  replacements: readonly ReproducedNotificationPush[]
): Promise<void> {
  if (!deps.pushService) return;

  for (const replacement of replacements) {
    await deps.deviceWork.scheduleOn(accountDeviceLane(replacement.row.userId as string), async () => {
      const handled = await pushReproducedNotification(deps, replacement).catch((error) => {
        notificationLogger.warn('reproduced notification push failed — rewrite already durable', {
          notificationId: replacement.row.id,
          error: error instanceof Error ? error.message : String(error),
        });
        return false;
      });
      if (!handled) {
        // Repli par le même rendez-vous que les révocations (#14274) :
        // attendre l'envoi d'origine capturé à l'annonce, sinon la
        // révocation part avant la bannière, ou ne part pas si `stale`
        // a lu `pushSent: false`.
        const resolved = await deps.pendingOriginalPushes.resolveRevoked([replacement.stale], replacement.pending);
        await sendNotificationRevocationPushes({ pushService: deps.pushService, revoked: resolved });
      }
    });
  }
}

/** `true` quand la bannière d'avant est remplacée ou qu'il n'y en a pas ; `false` ⇒ la révoquer. */
async function pushReproducedNotification(deps: ReproducedAnnouncementDependencies, replacement: ReproducedNotificationPush): Promise<boolean> {
  const { row, title, subtitle } = replacement;
  const userId = row.userId as string;

  // GW7 — mêmes substitutions de confidentialité que le push de création :
  // `showPreview:false` remplace le corps par un libellé générique localisé,
  // `showSenderName:false` neutralise le titre et le nom de l'acteur dans le
  // corps comme dans le subtitle (#19210). Une bannière de remplacement qui
  // les ignorerait rendrait en clair ce que la première avait masqué.
  const prefs = await deps.loadNotificationPrefs(userId);
  const showPreview = prefs ? prefs.showPreview ?? true : false;
  const showSenderName = prefs ? prefs.showSenderName ?? true : false;
  const banner = showPreview
    ? await bannerTextsWithoutActorName({ body: (row.content as string | null) ?? '', subtitle, actor: pushActorOfRow(row.actor), showSenderName, someone: async () => notificationString(await deps.resolveRecipientLang(userId), 'someone') })
    : null;
  const body = banner ? truncateByCodePoints(banner.body, 200) : notificationString(await deps.resolveRecipientLang(userId), 'push.private');

  // D-L1 (#7218) — même projection que le push de création (conversations
  // non lues, hors muettes) ; voir `computeConversationUnreadBadge`.
  const rowConversationId = (row.context as { conversationId?: unknown } | null)?.conversationId;
  const unread = () => conversationUnreadOf(
    deps.prisma, userId, typeof rowConversationId === 'string' ? rowConversationId : undefined);

  const data = reproducedPushData({ row, showSenderName });
  const { conversationId, messageId } = data;
  const link = conversationId
    ? (messageId ? `/conversations/${conversationId}?messageId=${messageId}` : `/conversations/${conversationId}`)
    : undefined;

  const category = pushCategoryForNotificationType(row.type as NotificationType);
  // La ligne RELUE juste avant l'envoi (#19211) : lue, mise en sourdine ou
  // retirée depuis l'annonce, elle ne re-sonne pas — la bannière d'avant est
  // révoquée au lieu d'être remplacée.
  const live = await deps.prisma.notification.findUnique({ where: { id: row.id as string } });
  if (!live) return false;
  let liveAudience = await reproducedPushAudience(live, deps.mutedConversationOf(userId, live.type as NotificationType));
  if (liveAudience === 'none' && replacement.pending.size > 0) {
    // `pushSent` de la relecture peut être périmé : l'envoi d'origine,
    // capturé à l'annonce, n'est pas encore soldé. Attendre son issue,
    // puis relire une fois — son flip précède son règlement (#14274).
    // Les promesses capturées ne rejettent jamais.
    await Promise.all([...replacement.pending.values()]);
    const settledLive = await deps.prisma.notification.findUnique({ where: { id: row.id as string } });
    if (!settledLive) return false;
    liveAudience = await reproducedPushAudience(settledLive, deps.mutedConversationOf(userId, settledLive.type as NotificationType));
  }
  if (liveAudience !== 'replace') return liveAudience === 'none';
  const results = await deps.pushService!.sendToUser({
    userId,
    // Jamais `voip` : une notification ordinaire livrée à PushKit ferait
    // sonner un faux appel (même raison qu'au chemin de création).
    types: ['apns', 'fcm'],
    payload: {
      title: showSenderName ? title : 'Meeshy',
      ...(banner?.subtitle ? { subtitle: banner.subtitle } : {}),
      body,
      ...(link ? { link } : {}),
      // `data.replacesNotificationId` annule la bannière d'AVANT ; la
      // coalescence native sur la même identité en est le second filet.
      collapseId: row.id as string,
      ...pushThreadFields({ type: row.type as NotificationType, conversationId }),
      ...(category ? { category } : {}),
      data,
    },
    unread,
    ...(prefs ? { preferences: prefs } : {}),
  });

  // Une ligne dont le premier push avait été bloqué (DND, préférences) porte
  // désormais une bannière : sans ce flip, son RETRAIT ultérieur ne la
  // révoquerait pas — la garde `pushSent` la croirait jamais poussée.
  await markPushDelivered(deps.prisma, row.id as string, results);
  return pushReachedADevice(results);
}
