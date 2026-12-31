import type { PushNotificationPayload } from './PushNotificationService';

/**
 * #13567 — le push FCM nomme le compte qu'il vise. Un appareil dont le compte s'est déconnecté hors ligne garde son
 * jeton rattaché à ce compte : sans ce champ, le client ne peut pas écarter un push qui ne vise plus le compte connecté.
 * La bannière APNs le porte aussi : un iPhone qui tient des comptes sur deux serveurs (production et staging) reçoit
 * les pushs du compte qui n'est pas actif, et son toucher ouvre CE compte, jamais sa conversation dans un autre.
 * Le navigateur le reçoit par la même voie FCM (`platform: 'web'`, carte `data`) : son service worker ne consomme
 * rien sous un autre compte et la page bascule avant d'ouvrir (#21304).
 * La sonnerie VoIP le porte aussi (#20764) : chaque compte d'un iPhone a ses chats protégés, et l'appel d'un compte qui
 * n'est pas ouvert tait le nom d'un chat selon les codes de l'appelé.
 * Champ AJOUTÉ (rétrocompatible) : un client antérieur l'ignore.
 */
export function withRecipient(payload: PushNotificationPayload, userId: string): PushNotificationPayload {
  return { ...payload, data: { ...(payload.data ?? {}), recipientUserId: userId } };
}
