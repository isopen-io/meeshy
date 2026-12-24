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
