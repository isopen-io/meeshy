import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MemberRole } from '@meeshy/shared/types/role-types';
import { actorHasMinimumRole } from '@meeshy/shared/utils/conversation-authority';
import { messageLifetimeAppliesTo } from '@meeshy/shared/utils/message-lifetime';
import { isBlockedBetween } from '../../utils/blocking';
import type { ConversationMetadataBody } from './conversation-metadata-update';

/**
 * QUI change QUOI sur une conversation — la moitié « droit » de
 * `PUT|PATCH /conversations/:id`, extraite de `core-lifecycle.ts` avec l'arrivée
 * de la durée de vie des messages (#26334), dont la règle diffère des autres :
 *
 * - en GROUPE, un administrateur de la conversation (un modérateur ne touche
 *   pas aux permissions) ;
 * - en DIRECTE, les DEUX membres, à égalité. Leurs rôles `creator`/`member`
 *   disent qui a ouvert le fil, pas une autorité sur l'autre : le pair, refusé
 *   par la garde de rang, est admis pour CE champ et pour lui seul. Et personne
 *   d'autre — pas même un administrateur de la plateforme ;
 * - jamais sur la conversation globale.
 */
export const MESSAGE_LIFETIME_FORBIDDEN_CODE = 'MESSAGE_LIFETIME_FORBIDDEN';
export const MESSAGE_LIFETIME_NOT_APPLICABLE_CODE = 'MESSAGE_LIFETIME_NOT_APPLICABLE';

export type ConversationUpdateRefusal = { readonly message: string; readonly code?: string };

export type ConversationUpdateActor = {
  readonly conversationRole: string | null | undefined;
  readonly platformRole: string | null | undefined;
  /** Participation VIVANTE dans la conversation (`participationEstVivante`). */
  readonly isLivingMember: boolean;
};

const LIFETIME_NOT_APPLICABLE: ConversationUpdateRefusal = {
  message: 'La conversation globale n\'a pas de durée de vie des messages',
  code: MESSAGE_LIFETIME_NOT_APPLICABLE_CODE,
};

const LIFETIME_DIRECT_MEMBERS_ONLY: ConversationUpdateRefusal = {
  message: 'Seuls les deux membres d\'un tête-à-tête règlent la durée de vie de ses messages',
  code: MESSAGE_LIFETIME_FORBIDDEN_CODE,
};

const LIFETIME_ADMIN_ONLY: ConversationUpdateRefusal = {
  message: 'Seul un administrateur du groupe règle la durée de vie des messages',
  code: MESSAGE_LIFETIME_FORBIDDEN_CODE,
};

const WRITE_POLICE = ['defaultWriteRole', 'isAnnouncementChannel', 'slowModeSeconds'] as const;

const names = (body: ConversationMetadataBody, fields: readonly (keyof ConversationMetadataBody)[]): boolean =>
  fields.some((field) => body[field] !== undefined);

const namesOnlyTheLifetime = (body: ConversationMetadataBody): boolean =>
  Object.entries(body).every(([field, value]) => value === undefined || field === 'messageLifetimeSeconds');

/** Ce que la durée de vie refuse où que l'on frappe — route de membre et route souveraine. */
export function refuseMessageLifetime(params: {
  readonly body: ConversationMetadataBody;
  readonly conversationType: string | null | undefined;
  readonly isLivingMember: boolean;
}): ConversationUpdateRefusal | null {
  if (params.body.messageLifetimeSeconds === undefined) return null;
  if (!messageLifetimeAppliesTo(params.conversationType)) return LIFETIME_NOT_APPLICABLE;
  if (params.conversationType === 'direct' && !params.isLivingMember) return LIFETIME_DIRECT_MEMBERS_ONLY;
  return null;
}

export function refuseConversationUpdate(params: {
  readonly body: ConversationMetadataBody;
  readonly conversationType: string | null | undefined;
  readonly actor: ConversationUpdateActor;
}): ConversationUpdateRefusal | null {
  const { body, conversationType, actor } = params;
  const isDirect = conversationType === 'direct';
  const setsLifetime = body.messageLifetimeSeconds !== undefined;
  const peerSetsLifetime = isDirect && actor.isLivingMember && setsLifetime && namesOnlyTheLifetime(body);

  if (!actorHasMinimumRole(actor, MemberRole.MODERATOR) && !peerSetsLifetime) {
    return setsLifetime && namesOnlyTheLifetime(body)
      ? (isDirect ? LIFETIME_DIRECT_MEMBERS_ONLY : LIFETIME_ADMIN_ONLY)
      : { message: 'Vous n\'êtes pas autorisé à modifier cette conversation' };
  }

  // Le rang d'écriture, le canal d'annonces, le mode lent et la traduction sont
  // des PERMISSIONS : un modérateur de conversation ne les touche pas. La
  // restriction lit la même colonne que la garde ci-dessus, en sens INVERSE —
  // l'une accorde, l'autre retient (#4008, #3941).
  if (!actorHasMinimumRole(actor, MemberRole.ADMIN)) {
    if (names(body, [...WRITE_POLICE, 'autoTranslateEnabled'])) return { message: 'Les modérateurs ne peuvent pas modifier les permissions' };
    if (setsLifetime && !isDirect) return LIFETIME_ADMIN_ONLY;
  }

  const lifetimeRefusal = refuseMessageLifetime({ body, conversationType, isLivingMember: actor.isLivingMember });
  if (lifetimeRefusal) return lifetimeRefusal;

  // Le rang d'écriture, le canal d'annonces et le mode lent décrivent la POLICE
  // d'un conteneur À HIÉRARCHIE. Un tête-à-tête n'en a pas (cf.
  // WRITE_HIERARCHY_FREE_TYPES dans `conversationWriteAdmission`) : les laisser
  // passer permettait à l'initiateur de faire TAIRE son pair, sans recours.
  // `autoTranslateEnabled`, `title`, `description`, `avatar` et `banner` ne
  // décrivent aucune hiérarchie et restent modifiables. Un type inconnu reste
  // permissif : la garde qui protège le pair est la règle d'admission, qui lit
  // le type sur la ligne AUTORITAIRE.
  if (isDirect && names(body, WRITE_POLICE)) {
    return { message: 'Un tête-à-tête n\'a pas de hiérarchie d\'écriture : ces réglages ne s\'y appliquent pas' };
  }
  return null;
}

/**
 * Changer la durée d'un tête-à-tête y écrit une ligne nommée. Entre deux
 * personnes dont l'une a bloqué l'autre, plus rien ne s'écrit : ce réglage
 * n'est pas un chemin de contournement.
 */
export async function refuseLifetimeAcrossBlock(
  prisma: Pick<PrismaClient, 'participant' | 'user'>,
  params: {
    readonly body: ConversationMetadataBody;
    readonly conversationId: string;
    readonly conversationType: string | null | undefined;
    readonly userId: string;
  },
): Promise<ConversationUpdateRefusal | null> {
  if (params.body.messageLifetimeSeconds === undefined || params.conversationType !== 'direct') return null;
  const peer = await prisma.participant.findFirst({
    where: { conversationId: params.conversationId, userId: { not: params.userId } },
    select: { userId: true },
  });
  if (!peer?.userId) return null;
  return (await isBlockedBetween(prisma, params.userId, peer.userId)) ? LIFETIME_DIRECT_MEMBERS_ONLY : null;
}
