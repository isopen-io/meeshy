import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MemberRole } from '@meeshy/shared/types/role-types';
import { actorHasMinimumRole } from '@meeshy/shared/utils/conversation-authority';
import { mayChangeCommonSettings } from '@meeshy/shared/utils/conversation-common-settings';
import { messageLifetimeAppliesTo } from '@meeshy/shared/utils/message-lifetime';
import { isBlockedBetween } from '../../utils/blocking';
import type { ConversationMetadataBody } from './conversation-metadata-update';

/**
 * QUI change QUOI sur une conversation — la moitié « droit » de
 * `PUT|PATCH /conversations/:id`.
 *
 * Les DEUX réglages COMMUNS — la durée de vie des messages (#26334) et le fond
 * commun (#26356) — ne suivent pas la règle des autres champs :
 *
 * - en GROUPE, un administrateur de la conversation (un modérateur garde le
 *   titre, la description et les images) ;
 * - en DIRECTE, les DEUX membres, à égalité. Leurs rôles `creator`/`member`
 *   disent qui a ouvert le fil, pas une autorité sur l'autre : le pair, refusé
 *   par la garde de rang, est admis pour CES champs et pour eux seuls. Et
 *   personne d'autre — pas même un administrateur de la plateforme ;
 * - jamais sur la conversation globale.
 *
 * Le fond se juge par la loi partagée (`mayChangeCommonSettings`), que les
 * clients lisent pour n'offrir le réglage qu'à qui peut le changer. La durée,
 * livrée avant elle, garde ses réponses : un type que ce serveur ne connaît pas
 * et une conversation avec une autre messagerie la règlent, le fond non.
 */
export const MESSAGE_LIFETIME_FORBIDDEN_CODE = 'MESSAGE_LIFETIME_FORBIDDEN';
export const MESSAGE_LIFETIME_NOT_APPLICABLE_CODE = 'MESSAGE_LIFETIME_NOT_APPLICABLE';
export const SHARED_BACKGROUND_FORBIDDEN_CODE = 'SHARED_BACKGROUND_FORBIDDEN';
export const SHARED_BACKGROUND_NOT_APPLICABLE_CODE = 'SHARED_BACKGROUND_NOT_APPLICABLE';

export type ConversationUpdateRefusal = { readonly message: string; readonly code?: string };

export type ConversationUpdateActor = {
  readonly conversationRole: string | null | undefined;
  readonly platformRole: string | null | undefined;
  /** Participation VIVANTE dans la conversation (`participationEstVivante`). */
  readonly isLivingMember: boolean;
};

type ConversationType = string | null | undefined;

type CommonSettingRefusals = {
  readonly notApplicable: ConversationUpdateRefusal;
  readonly directMembersOnly: ConversationUpdateRefusal;
  readonly adminOnly: ConversationUpdateRefusal;
};

type CommonSettingRule = CommonSettingRefusals & {
  readonly appliesTo: (conversationType: ConversationType) => boolean;
  readonly refuse: (conversationType: ConversationType, actor: ConversationUpdateActor) => ConversationUpdateRefusal | null;
};

const LIFETIME_REFUSALS: CommonSettingRefusals = {
  notApplicable: { message: 'La conversation globale n\'a pas de durée de vie des messages', code: MESSAGE_LIFETIME_NOT_APPLICABLE_CODE },
  directMembersOnly: { message: 'Seuls les deux membres d\'un tête-à-tête règlent la durée de vie de ses messages', code: MESSAGE_LIFETIME_FORBIDDEN_CODE },
  adminOnly: { message: 'Seul un administrateur du groupe règle la durée de vie des messages', code: MESSAGE_LIFETIME_FORBIDDEN_CODE },
};

const BACKGROUND_REFUSALS: CommonSettingRefusals = {
  notApplicable: { message: 'Cette conversation n\'a pas de fond commun', code: SHARED_BACKGROUND_NOT_APPLICABLE_CODE },
  directMembersOnly: { message: 'Seuls les deux membres d\'un tête-à-tête choisissent son fond commun', code: SHARED_BACKGROUND_FORBIDDEN_CODE },
  adminOnly: { message: 'Seul un administrateur du groupe choisit le fond commun', code: SHARED_BACKGROUND_FORBIDDEN_CODE },
};

/** Le fond commun existe là où le membre le mieux placé pourrait le changer. */
const sharedBackgroundAppliesTo = (conversationType: ConversationType): boolean =>
  mayChangeCommonSettings({ conversationType, conversationRole: MemberRole.CREATOR, isLivingMember: true, blocked: false });

const COMMON_SETTINGS = {
  messageLifetimeSeconds: {
    ...LIFETIME_REFUSALS,
    appliesTo: messageLifetimeAppliesTo,
    refuse: (conversationType, actor) => {
      if (conversationType === 'direct') return actor.isLivingMember ? null : LIFETIME_REFUSALS.directMembersOnly;
      if (!actor.isLivingMember || !actorHasMinimumRole(actor, MemberRole.ADMIN)) return LIFETIME_REFUSALS.adminOnly;
      return messageLifetimeAppliesTo(conversationType) ? null : LIFETIME_REFUSALS.notApplicable;
    },
  },
  sharedBackground: {
    ...BACKGROUND_REFUSALS,
    appliesTo: sharedBackgroundAppliesTo,
    refuse: (conversationType, actor) => {
      if (mayChangeCommonSettings({ conversationType, ...actor, blocked: false })) return null;
      if (actor.isLivingMember && !sharedBackgroundAppliesTo(conversationType)) return BACKGROUND_REFUSALS.notApplicable;
      return conversationType === 'direct' ? BACKGROUND_REFUSALS.directMembersOnly : BACKGROUND_REFUSALS.adminOnly;
    },
  },
} as const satisfies Partial<Record<keyof ConversationMetadataBody, CommonSettingRule>>;

type CommonSetting = keyof typeof COMMON_SETTINGS;

/** L'ordre décide de la réponse quand les deux sont refusés : la durée d'abord. */
const COMMON_SETTING_FIELDS: readonly CommonSetting[] = ['messageLifetimeSeconds', 'sharedBackground'];

const isCommonSetting = (field: string): boolean => (COMMON_SETTING_FIELDS as readonly string[]).includes(field);

const WRITE_POLICE = ['defaultWriteRole', 'isAnnouncementChannel', 'slowModeSeconds'] as const;

const names = (body: ConversationMetadataBody, fields: readonly (keyof ConversationMetadataBody)[]): boolean =>
  fields.some((field) => body[field] !== undefined);

const rulesNamedBy = (body: ConversationMetadataBody): readonly CommonSettingRule[] =>
  COMMON_SETTING_FIELDS.filter((field) => body[field] !== undefined).map((field) => COMMON_SETTINGS[field]);

const namesOnlyCommonSettings = (body: ConversationMetadataBody): boolean =>
  names(body, COMMON_SETTING_FIELDS) && Object.entries(body).every(([field, value]) => value === undefined || isCommonSetting(field));

const firstRefusal = (
  rules: readonly CommonSettingRule[],
  refuse: (rule: CommonSettingRule) => ConversationUpdateRefusal | null,
): ConversationUpdateRefusal | null => rules.map(refuse).find((refusal) => refusal !== null) ?? null;

/**
 * Ce qu'un administrateur de la PLATEFORME, absent de la conversation, ne règle
 * pas depuis la route souveraine : un tête-à-tête appartient à ses deux membres,
 * et un réglage qui n'existe pas ici ne s'y écrit pas.
 */
export function refuseSovereignCommonSettings(params: {
  readonly body: ConversationMetadataBody;
  readonly conversationType: ConversationType;
}): ConversationUpdateRefusal | null {
  return firstRefusal(rulesNamedBy(params.body), (rule) => {
    if (!rule.appliesTo(params.conversationType)) return rule.notApplicable;
    return params.conversationType === 'direct' ? rule.directMembersOnly : null;
  });
}

export function refuseConversationUpdate(params: {
  readonly body: ConversationMetadataBody;
  readonly conversationType: ConversationType;
  readonly actor: ConversationUpdateActor;
}): ConversationUpdateRefusal | null {
  const { body, conversationType, actor } = params;

  if (!namesOnlyCommonSettings(body) && !actorHasMinimumRole(actor, MemberRole.MODERATOR)) {
    return { message: 'Vous n\'êtes pas autorisé à modifier cette conversation' };
  }

  // Le rang d'écriture, le canal d'annonces, le mode lent et la traduction sont
  // des PERMISSIONS : un modérateur de conversation ne les touche pas. La
  // restriction lit la même colonne que la garde ci-dessus, en sens INVERSE —
  // l'une accorde, l'autre retient (#4008, #3941).
  if (names(body, [...WRITE_POLICE, 'autoTranslateEnabled']) && !actorHasMinimumRole(actor, MemberRole.ADMIN)) {
    return { message: 'Les modérateurs ne peuvent pas modifier les permissions' };
  }

  const refusal = firstRefusal(rulesNamedBy(body), (rule) => rule.refuse(conversationType, actor));
  if (refusal) return refusal;

  // Le rang d'écriture, le canal d'annonces et le mode lent décrivent la POLICE
  // d'un conteneur À HIÉRARCHIE. Un tête-à-tête n'en a pas (cf.
  // WRITE_HIERARCHY_FREE_TYPES dans `conversationWriteAdmission`) : les laisser
  // passer permettait à l'initiateur de faire TAIRE son pair, sans recours.
  // `autoTranslateEnabled`, `title`, `description`, `avatar` et `banner` ne
  // décrivent aucune hiérarchie et restent modifiables. Un type inconnu reste
  // permissif : la garde qui protège le pair est la règle d'admission, qui lit
  // le type sur la ligne AUTORITAIRE.
  if (conversationType === 'direct' && names(body, WRITE_POLICE)) {
    return { message: 'Un tête-à-tête n\'a pas de hiérarchie d\'écriture : ces réglages ne s\'y appliquent pas' };
  }
  return null;
}

/** L'autre personne d'un tête-à-tête ; `null` si son compte n'y est plus. */
export async function directPeerId(
  prisma: Pick<PrismaClient, 'participant'>,
  params: { readonly conversationId: string; readonly userId: string },
): Promise<string | null> {
  const peer = await prisma.participant.findFirst({
    where: { conversationId: params.conversationId, userId: { not: params.userId } },
    select: { userId: true },
  });
  return peer?.userId ?? null;
}

/**
 * Changer un réglage commun d'un tête-à-tête y écrit une ligne nommée. Entre
 * deux personnes dont l'une a bloqué l'autre, plus rien ne s'écrit : ces
 * réglages ne sont pas un chemin de contournement.
 */
export async function refuseCommonSettingsAcrossBlock(
  prisma: Pick<PrismaClient, 'participant' | 'user'>,
  params: {
    readonly body: ConversationMetadataBody;
    readonly conversationId: string;
    readonly conversationType: ConversationType;
    readonly userId: string;
  },
): Promise<ConversationUpdateRefusal | null> {
  const [rule] = rulesNamedBy(params.body);
  if (!rule || params.conversationType !== 'direct') return null;
  const peerId = await directPeerId(prisma, params);
  if (!peerId) return null;
  return (await isBlockedBetween(prisma, params.userId, peerId)) ? rule.directMembersOnly : null;
}
