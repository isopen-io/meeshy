/**
 * LA LOI DU BRING (#13936, #14407) : qui peut faire sonner qui, maintenant. Relue à l'envoi, juste avant la sonnerie,
 * et avant de dire une réponse (#26042) : un lien rompu ou un blocage pendant la sonnerie ne laisse rien partir.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { BRING_ERROR_CODES, type BringErrorCode } from '@meeshy/shared/types/bring';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import { declaredAgeClass } from '@meeshy/shared/utils/age';
import { resolveRelationAccessWithReception } from '@meeshy/shared/utils/relation-emitter-consent';
import type { RelationThresholds } from '@meeshy/shared/utils/relation-levels';
import { isBlockedBetween } from '../../utils/blocking';
import { RECIPIENT_LANG_SELECT, recipientLanguage, type RecipientLanguagePrefs } from '../../utils/recipient-language';
import { niveauEffectif } from '../friendship';
import { bloodBundleAcceptedOf } from '../relations/relationConsent';
import { ACCOUNT_STATE_SELECT, isUsableAccount, type AccountState } from '../relations/usableAccount';

export type BringLawDeps = {
  readonly prisma: Pick<PrismaClient, 'user' | 'friendRequest' | 'userRelation' | 'relationFeatureSetting' | 'userPreferences'>;
  readonly thresholds: RelationThresholds;
  readonly now: () => Date;
  /** L'interrupteur du SERVICE (`BRING_ENABLED`, éteint par défaut) : coupé, personne ne sonne personne. */
  readonly enabled: boolean;
  readonly report: (message: string, error: unknown) => void;
};

export type BringRefusal = { readonly ok: false; readonly status: number; readonly code: BringErrorCode; readonly message: string };

export const refuse = (status: number, code: BringErrorCode, message: string): BringRefusal => ({ ok: false, status, code, message });
export const NOT_ALLOWED = refuse(403, BRING_ERROR_CODES.NOT_ALLOWED, 'Bring indisponible');
export const QUOTA = refuse(429, BRING_ERROR_CODES.QUOTA_EXCEEDED, "Plus de Bring aujourd'hui vers cette personne");
export const UNAVAILABLE = refuse(503, BRING_ERROR_CODES.UNAVAILABLE, 'Bring momentanément indisponible');
export const NOT_FOUND = refuse(404, BRING_ERROR_CODES.NOT_FOUND, 'Bring introuvable');
export const CANCELLED = refuse(404, BRING_ERROR_CODES.CANCELLED, 'Bring annulé avant de sonner');
export const DISABLED = refuse(403, BRING_ERROR_CODES.DISABLED, 'Bring indisponible');

const USER_SELECT = {
  id: true,
  role: true,
  ...ACCOUNT_STATE_SELECT,
  timezone: true,
  birthDate: true,
  displayName: true,
  username: true,
  avatar: true,
  ...RECIPIENT_LANG_SELECT,
} as const;

export type Party = RecipientLanguagePrefs & AccountState & {
  readonly id: string;
  readonly timezone: string | null;
  readonly birthDate: Date | null;
  readonly displayName: string | null;
  readonly username: string;
  readonly avatar: string | null;
};

export type Judged =
  | {
      readonly ok: true;
      readonly level: RelationLevel;
      readonly perDay: number | null;
      readonly sender: Party;
      readonly recipient: Party;
      /** La langue de CADRAGE du destinataire (titre et corps du push). */
      readonly language: string;
      /** `notification.showSenderName` du destinataire : faux ⇒ ni nom ni avatar sur l'écran verrouillé. */
      readonly showSenderName: boolean;
      /** `notification.showPreview` du destinataire : faux ⇒ le push ne porte pas le message choisi. */
      readonly showPreview: boolean;
    }
  | BringRefusal;

/** Le plafond du jour pour un niveau OUVERT par la loi ; `null` = illimité. */
const perDayFor = (thresholds: RelationThresholds, level: RelationLevel): number | null => {
  const quotas: Readonly<Record<string, number | null>> = thresholds.bring.perDay;
  return Object.prototype.hasOwnProperty.call(quotas, level) ? (quotas[level] ?? null) : 0;
};

/**
 * L'interrupteur GLOBAL « Recevoir des Bring » (`notification.bringEnabled`, #14407) :
 * absent ⇒ reçu. Une lecture qui échoue FERME — un son qui passe Ne pas déranger ne
 * part pas sur un doute.
 */
type ReceptionPrefs = { readonly receives: boolean; readonly showSenderName: boolean; readonly showPreview: boolean };

export async function receptionPrefs(deps: Pick<BringLawDeps, 'prisma' | 'report'>, userId: string): Promise<ReceptionPrefs> {
  try {
    const row = await deps.prisma.userPreferences.findUnique({ where: { userId }, select: { notification: true } });
    const notification = (row?.notification ?? {}) as Record<string, unknown>;
    return { receives: notification.bringEnabled !== false, showSenderName: notification.showSenderName !== false, showPreview: notification.showPreview !== false };
  } catch (error) {
    deps.report('Bring reception preferences unreadable', error);
    return { receives: false, showSenderName: false, showPreview: false };
  }
}

export async function judge(deps: BringLawDeps, fromUserId: string, toUserId: string): Promise<Judged> {
  if (!deps.enabled) return DISABLED;
  const [blocked, level, sender, recipient, setting, prefs] = await Promise.all([
    isBlockedBetween(deps.prisma, fromUserId, toUserId),
    niveauEffectif(deps.prisma, fromUserId, toUserId),
    deps.prisma.user.findUnique({ where: { id: fromUserId }, select: USER_SELECT }),
    deps.prisma.user.findUnique({ where: { id: toUserId }, select: USER_SELECT }),
    deps.prisma.relationFeatureSetting.findUnique({
      where: { ownerId_otherId: { ownerId: toUserId, otherId: fromUserId } },
      select: { bringBlockedAt: true, bloodBundleAcceptedAt: true, bloodBundleVersion: true },
    }),
    receptionPrefs(deps, toUserId),
  ]);
  if (!isUsableAccount(sender) || !isUsableAccount(recipient)) return NOT_ALLOWED;

  const now = deps.now();
  const verdict = resolveRelationAccessWithReception({
    viewerId: fromUserId,
    targetId: toUserId,
    grantedByViewer: level,
    grantedByTarget: level,
    sharesCommunity: false,
    blockedEitherWay: blocked,
    viewerMinor: declaredAgeClass(sender.birthDate, now),
    targetMinor: declaredAgeClass(recipient.birthDate, now),
    viewerRole: sender.role,
    targetRole: recipient.role,
    feature: 'bring',
    cut: !prefs.receives || Boolean(setting?.bringBlockedAt),
    bloodBundleAccepted: bloodBundleAcceptedOf(setting),
  });
  if (!verdict.allowed) return NOT_ALLOWED;

  const perDay = perDayFor(deps.thresholds, verdict.effectiveLevel);
  if (perDay === 0) return NOT_ALLOWED;
  return {
    ok: true,
    level: verdict.effectiveLevel,
    perDay,
    sender,
    recipient,
    language: recipientLanguage(recipient, 'fr'),
    showSenderName: prefs.showSenderName,
    showPreview: prefs.showPreview,
  };
}
