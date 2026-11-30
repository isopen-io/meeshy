/**
 * **L'ancienneté d'un APPAREIL, mesurée depuis sa première connexion au
 * compte** (#21178, #21181) — la loi UNIQUE que lisent le changement de mot de
 * passe (48 h) et la fermeture des autres sessions (72 h).
 *
 * ## Ce qui fait « le même appareil »
 *
 * La concordance de `isLoginFromUnrecognisedDevice` (#9608), jamais les
 * colonnes enrichies par les en-têtes du client : l'appareil RELU par le
 * serveur dans l'agent stocké, le pays déduit de l'adresse attestée, et le
 * modèle quand l'ancienne session en porte un. Copier deux en-têtes de la
 * victime ne fait donc pas hériter de l'ancienneté de son téléphone.
 *
 * ## Une révocation de sécurité remet la mesure à zéro
 *
 * Une session close pour un motif de `SESSION_REVOCATION_REASONS` ne compte
 * pas, et rien de ce qui la PRÉCÈDE ne compte plus : la personne a retiré sa
 * confiance à cet appareil. Sans cette borne, un voleur qui s'est connecté une
 * première fois, déconnecté proprement, puis s'est fait révoquer, retrouverait
 * l'ancienneté de sa toute première session à la connexion suivante.
 *
 * ## Fail-closed
 *
 * Un appareil dont le serveur ne lit aucune empreinte est traité comme neuf :
 * la mesure part de la session courante. La session courante compte toujours —
 * elle est la preuve minimale d'ancienneté, et elle seule ne peut pas mentir.
 */
import { DEVICE_SENIORITY_DELAYS_MS } from '@meeshy/shared/types/device-seniority';
import {
  deviceFingerprint,
  deviceIdentityFromInfo,
  isLoginFromUnrecognisedDevice,
  SESSION_REVOCATION_REASONS,
  type RequestDeviceInfo,
} from './new-device';

export type SeniorityRow = {
  readonly id: string;
  readonly createdAt: Date;
  readonly userAgent: string | null;
  readonly deviceModel: string | null;
  readonly country: string | null;
  readonly isValid: boolean;
  readonly invalidatedReason: string | null;
  readonly invalidatedAt: Date | null;
};

export type DeviceSeniority = {
  readonly firstSeenAt: Date;
  readonly canChangePasswordAt: Date;
  readonly canRevokeOthersAt: Date;
};

type AgentParser = (userAgent: string | null) => RequestDeviceInfo | null;

const revokedForSecurity = (session: SeniorityRow): boolean =>
  !session.isValid && SESSION_REVOCATION_REASONS.has(session.invalidatedReason ?? '');

const datesFrom = (firstSeenAt: Date): DeviceSeniority => ({
  firstSeenAt,
  canChangePasswordAt: new Date(firstSeenAt.getTime() + DEVICE_SENIORITY_DELAYS_MS.changePassword),
  canRevokeOthersAt: new Date(firstSeenAt.getTime() + DEVICE_SENIORITY_DELAYS_MS.revokeOthers),
});

export function deviceSeniority(params: {
  readonly current: SeniorityRow;
  readonly history: readonly SeniorityRow[];
  readonly parseAgent: AgentParser;
}): DeviceSeniority {
  const { current, history, parseAgent } = params;
  const lu = deviceIdentityFromInfo(parseAgent(current.userAgent), current.userAgent);
  if (deviceFingerprint(lu) === '') return datesFrom(current.createdAt);

  const evidence = {
    userAgent: current.userAgent,
    declaredModel: current.deviceModel,
    attestedCountry: current.country,
  };
  const sameDevice = history.filter(
    (session) => session.id !== current.id && !isLoginFromUnrecognisedDevice([session], evidence, parseAgent)
  );

  const resetAt = sameDevice
    .filter(revokedForSecurity)
    .map((session) => (session.invalidatedAt ?? session.createdAt).getTime())
    .reduce<number | null>((latest, at) => (latest === null || at > latest ? at : latest), null);

  const firstSeen = sameDevice
    .filter((session) => !revokedForSecurity(session))
    .filter((session) => resetAt === null || session.createdAt.getTime() >= resetAt)
    .map((session) => session.createdAt.getTime())
    .reduce((earliest, at) => Math.min(earliest, at), current.createdAt.getTime());

  return datesFrom(new Date(firstSeen));
}
