/**
 * LA FIN D'UN PUSH (#26334) — un push que le transporteur retient, téléphone
 * éteint ou hors réseau, ne s'affiche pas après la fin de ce qu'il annonce :
 * son texte resterait sur l'écran verrouillé quand plus aucune lecture ne le sert.
 */

/** Au-delà, rien à borner : FCM ne garde aucun push plus longtemps, et refuse une durée plus longue. */
const CARRIER_RETENTION_MS = 28 * 24 * 60 * 60 * 1000;

type Headers = Readonly<Record<string, string>>;
type FcmMessage = {
  readonly android?: object;
  readonly apns?: { readonly headers?: Headers };
  readonly webpush?: { readonly headers?: Headers };
};

/** Ce qui borne le push d'un message : son échéance, et la durée réglée par sa conversation. */
export type PushedMessageEnd = { readonly expiresAt?: Date | null; readonly lifetimeSeconds?: number | null };

/**
 * La fin du push, prête à étaler : le transporteur ne le garde jamais plus longtemps que la durée réglée. Le message
 * qui attend encore sa réception n'a pas d'échéance ferme, et part de chez le lecteur cette durée-là après qu'un seul
 * de ses appareils l'a reçu : un second, rallumé le lendemain, afficherait le texte de ce qui n'existe plus pour lui.
 */
export function pushEndOf({ expiresAt, lifetimeSeconds }: PushedMessageEnd, now: Date = new Date()): { readonly endsAt?: Date } {
  const kept = lifetimeSeconds ? now.getTime() + lifetimeSeconds * 1000 : Number.POSITIVE_INFINITY;
  const end = Math.min(kept, expiresAt?.getTime() ?? Number.POSITIVE_INFINITY);
  return Number.isFinite(end) ? { endsAt: new Date(end) } : {};
}

/** La même fin pour une bannière RÉÉCRITE : sa ligne ne porte que l'échéance, la durée ne se relit que si elle ne borne rien. */
export async function rewrittenPushEndOf(
  { expiresAt }: Pick<PushedMessageEnd, 'expiresAt'>,
  readLifetime: () => Promise<{ readonly lifetimeSeconds: number | null } | null>,
  now: Date = new Date(),
): Promise<{ readonly endsAt?: Date }> {
  const boundsAlone = !expiresAt || expiresAt.getTime() - now.getTime() < CARRIER_RETENTION_MS;
  const message = boundsAlone ? null : await readLifetime().catch(() => null);
  return pushEndOf({ expiresAt, lifetimeSeconds: message?.lifetimeSeconds }, now);
}

/** `apns-expiration` : la seconde après laquelle Apple ne livre plus. */
export const apnsExpirationOf = (endsAt: Date): number => Math.floor(endsAt.getTime() / 1000);

/** Le message FCM, borné à `endsAt` dans les mots de sa plateforme ; sans fin, le même message. */
export function fcmMessageUntil(
  message: FcmMessage,
  platform: string,
  endsAt: Date | null | undefined,
  now: Date = new Date(),
): FcmMessage {
  if (!endsAt) return message;
  const left = Math.max(0, endsAt.getTime() - now.getTime());
  if (left >= CARRIER_RETENTION_MS) return message;
  switch (platform) {
    case 'android':
      return { ...message, android: { ...message.android, ttl: left } };
    case 'ios':
      return { ...message, apns: { ...message.apns, headers: { ...message.apns?.headers, 'apns-expiration': String(apnsExpirationOf(endsAt)) } } };
    case 'web':
      return { ...message, webpush: { ...message.webpush, headers: { ...message.webpush?.headers, TTL: String(Math.floor(left / 1000)) } } };
    default:
      return message;
  }
}
