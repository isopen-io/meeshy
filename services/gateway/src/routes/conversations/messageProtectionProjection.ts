import {
  servedMessageLifetimeFor,
  SERVED_MESSAGE_LIFETIME_SELECT,
  WITHOUT_RAW_LIFETIME,
  type ServedMessageLifetime,
} from '@meeshy/shared/utils/message-lifetime';
import { servedEphemeralExpiresAt } from '@meeshy/shared/utils/ephemeral-countdown';
import type { MessageProtectionRow } from './messages-list-query-types';
import type { EphemeralReaderResolution } from './ephemeralReaderDeadlines';

/**
 * Les quatre familles de protection d'un message — vue unique, flou,
 * expiration, et le bitfield qui les résume — plus les deux compteurs de
 * limite/vues de la vue unique. Source UNIQUE du `select` Prisma ET de la
 * projection servie : #4885 a mesuré que `GET .../messages/search` les
 * réécrivait à la main sans elles, laissant un message à vue unique trouvé
 * par recherche FORWARDABLE (le garde côté client lit `isViewOnce`, absent
 * de la réponse). Toute route qui sert `Message.content` doit ce bloc, ou
 * dire pourquoi non (#4885 critère 4).
 */
export const MESSAGE_PROTECTION_SELECT = {
  isViewOnce: true,
  maxViewOnceCount: true,
  viewOnceCount: true,
  isBlurred: true,
  effectFlags: true,
  expiresAt: true,
  // #7451 — la DURÉE. C'est elle, et non l'échéance, qui est la même pour tout
  // le monde : les trois clients en dérivent leur décompte local.
  ephemeralDuration: true,
  // #26334 — la durée de vie de la conversation, gravée à l'envoi.
  ...SERVED_MESSAGE_LIFETIME_SELECT,
} as const;

/** S'étale aussi sur une ligne brute : les colonnes de durée y sont effacées, pas seulement omises. */
export type ServedMessageProtection = Omit<MessageProtectionRow, keyof typeof WITHOUT_RAW_LIFETIME>
  & Pick<typeof WITHOUT_RAW_LIFETIME, 'lifetimeStartedAt'>
  & ServedMessageLifetime;

/**
 * Projette les mêmes champs depuis une ligne Prisma déjà chargée — le pendant
 * servi de `MESSAGE_PROTECTION_SELECT`.
 *
 * ─── `expiresAt` N'EST PLUS LA COLONNE, POUR UN ÉPHÉMÈRE (#7451) ────────────
 *
 * Depuis la directive du 2026-09-22, `Message.expiresAt` porte l'heure de
 * DESTRUCTION du contenu — une valeur INTERNE, qui vaut le plafond de rétention
 * tant que personne n'a reçu, et qui recule à mesure que les destinataires
 * reçoivent. La servir telle quelle ferait afficher « ce message disparaît dans
 * 7 jours » sous un éphémère de trente secondes.
 *
 * Ce qui se sert est l'échéance du LECTEUR : `D(lecteur)` pour un destinataire,
 * la plus tardive des `D(u)` connues pour l'expéditeur, `null` tant que rien
 * n'a démarré. D'où le second paramètre — et d'où son ABSENCE qui, pour un
 * éphémère, sert `null` plutôt que la colonne : une porte de service échoue en
 * montrant MOINS, jamais plus. Un appelant qui n'a pas résolu les échéances
 * sert donc un message sans décompte, jamais le décompte de quelqu'un d'autre.
 *
 * L'expéditeur d'une COPIE transférée (durée ET après lecture, #9588) reçoit
 * « envoi + durée » : d'où `createdAt`, lu sur la ligne quand elle le porte.
 * Sans lui, la destruction moins la grâce borne seule.
 *
 * Un message NON éphémère (`ephemeralDuration` nul) garde la colonne intacte :
 * c'est le chemin de la grâce de vue unique, que ce lot ne touche pas.
 *
 * ─── LA DURÉE DE VIE : MÊME LOI, MÊME DÉFAUT FERMÉ (#26334) ─────────────────
 *
 * En directe, l'échéance dit quand l'autre a reçu. `readsDeadline` est le
 * verdict de `lifetimeDeadlineView` pour CE lecteur et CETTE ligne ; un appelant
 * qui ne l'a pas résolu sert `null`, « on attend ».
 */
export function mapMessageProtectionFields(
  message: MessageProtectionRow & {
    readonly createdAt?: Date | string | null;
    readonly messageSource: string | null | undefined;
  },
  reader?: EphemeralReaderResolution,
  readsDeadline = false,
): ServedMessageProtection {
  return {
    isViewOnce: message.isViewOnce,
    maxViewOnceCount: message.maxViewOnceCount,
    viewOnceCount: message.viewOnceCount,
    isBlurred: message.isBlurred,
    effectFlags: message.effectFlags,
    ephemeralDuration: message.ephemeralDuration ?? null,
    ...WITHOUT_RAW_LIFETIME,
    ...servedMessageLifetimeFor(message, { readsDeadline }),
    expiresAt: servedEphemeralExpiresAt({
      ephemeralDuration: message.ephemeralDuration,
      effectFlags: message.effectFlags,
      rawExpiresAt: message.expiresAt ?? null,
      sentAt: message.createdAt ?? null,
      isSender: reader?.isSender ?? false,
      readerDeadline: reader?.readerDeadline ?? null,
      latestRecipientDeadline: reader?.latestRecipientDeadline ?? null,
    }),
  };
}
