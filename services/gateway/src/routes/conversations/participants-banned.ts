import type { FastifyInstance, preValidationHookHandler } from 'fastify'
import type { PrismaClient } from '@meeshy/shared/prisma/client'
import { MemberRole } from '@meeshy/shared/types/role-types'
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas'
import { actorHasMinimumRole } from '@meeshy/shared/utils/conversation-authority'
import { resolveParticipantAvatar, resolveParticipantDisplayName } from '@meeshy/shared/utils/participant-helpers'
import type { UnifiedAuthRequest } from '../../middleware/auth'
import { resolveConversationId } from '../../utils/conversation-id-cache'
import { sendSuccess } from '../../utils/response'
import { PARTICIPATION_VIVANTE } from './utils/access-control'
import { participantActionRefusal } from './utils/participant-authority'
import { accorder, refuser, type VerdictDeGeste } from './utils/participant-geste-verdict'
import { repondreAuRefus } from './utils/participant-geste-reponse'

/**
 * #23697 — LA LISTE DES BANNIS d'une conversation, pour qui peut les relever.
 *
 * `GET …/participants` ne sert que les lignes ACTIVES ; un bannissement ferme
 * la ligne, donc la personne bannie disparaissait de toute lecture. Le geste
 * « Lever le bannissement » n'était joignable que dans la seconde qui suivait
 * le ban, sur le seul client qui gardait la ligne en mémoire (iOS), et jamais
 * depuis le web ni Android.
 *
 * Même plancher que la levée (`leverBannissementDeParticipant`) : MODÉRATEUR,
 * opposé AVANT toute lecture des bannis — un simple membre n'a rien à
 * apprendre de l'existence d'un bannissement. Chaque ligne dit si l'acteur peut
 * la lever (`canLift`), par la MÊME comparaison de rang que la levée : un
 * banni de rang égal ou supérieur est listé, et seul qui pouvait le bannir le
 * relève.
 *
 * Ce qui est servi est une projection FERMÉE : identité, rang, date du
 * bannissement. Ni contact, ni présence, ni lien d'entrée — le schéma de
 * réponse les retirerait, mais le retrait se fait à la source.
 */
export const BANNED_PARTICIPANTS_PAGE = 100

export type BanniServi = {
  readonly participantId: string
  readonly userId: string | null
  readonly username: string | null
  readonly displayName: string
  readonly avatar: string | null
  readonly role: string
  readonly bannedAt: string
  readonly canLift: boolean
}

type DemandeDeBannis = {
  readonly prisma: Pick<PrismaClient, 'participant'>
  readonly conversationIdentifier: string
  readonly currentUserId: string
  readonly platformRole: string | undefined
}

type LigneBannie = {
  readonly id: string
  readonly userId: string | null
  readonly role: string | null
  readonly displayName: string | null
  readonly avatar: string | null
  readonly bannedAt: Date | null
  readonly user: { readonly username: string | null; readonly displayName: string | null; readonly avatar: string | null } | null
}

const nonVide = (value: string | null | undefined): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null

export async function listerBannis(demande: DemandeDeBannis): Promise<VerdictDeGeste<readonly BanniServi[]>> {
  const { prisma, currentUserId } = demande
  const conversationId = await resolveConversationId(prisma as PrismaClient, demande.conversationIdentifier) ?? demande.conversationIdentifier

  // La participation VIVANTE : un modérateur banni-mais-actif (ligne héritée) ne relit pas les bannis.
  const acteur = await prisma.participant.findFirst({
    where: { conversationId, userId: currentUserId, ...PARTICIPATION_VIVANTE },
    select: { id: true, role: true },
  })
  if (!acteur) return refuser(404, 'Vous ne participez pas à cette conversation')

  const actor = { conversationRole: acteur.role, platformRole: demande.platformRole }
  if (!actorHasMinimumRole(actor, MemberRole.MODERATOR)) {
    return refuser(403, 'Vous n\'avez pas les droits pour voir les bannissements')
  }

  const lignes = await prisma.participant.findMany({
    // `isSet` ET `not: null` : sous un pipeline d'agrégation, un champ ABSENT apparie `not: null`.
    where: { conversationId, bannedAt: { isSet: true, not: null } },
    select: {
      id: true,
      userId: true,
      role: true,
      displayName: true,
      avatar: true,
      bannedAt: true,
      user: { select: { username: true, displayName: true, avatar: true } },
    },
    orderBy: { bannedAt: 'desc' },
    take: BANNED_PARTICIPANTS_PAGE,
  }) as readonly LigneBannie[]

  return accorder(lignes.flatMap((ligne): readonly BanniServi[] => {
    if (!ligne.bannedAt) return []
    const username = nonVide(ligne.user?.username)
    return [{
      participantId: ligne.id,
      userId: ligne.userId ?? null,
      username,
      displayName: resolveParticipantDisplayName(ligne) ?? username ?? '',
      avatar: resolveParticipantAvatar(ligne),
      role: ligne.role ?? MemberRole.MEMBER,
      bannedAt: ligne.bannedAt.toISOString(),
      canLift: participantActionRefusal({ actor, targetRole: ligne.role, floor: MemberRole.MODERATOR }) === null,
    }]
  }))
}

const banniSchema = {
  type: 'object',
  required: ['participantId', 'userId', 'username', 'displayName', 'avatar', 'role', 'bannedAt', 'canLift'],
  properties: {
    participantId: { type: 'string', description: 'Participant ID — la clé que `…/unban` accepte, seule identité d\'un visiteur sans compte' },
    userId: { type: 'string', nullable: true },
    username: { type: 'string', nullable: true },
    displayName: { type: 'string' },
    avatar: { type: 'string', nullable: true },
    role: { type: 'string', description: 'Rang DANS la conversation au moment du bannissement' },
    bannedAt: { type: 'string', format: 'date-time' },
    canLift: { type: 'boolean', description: 'L\'appelant peut-il lever ce bannissement (rang strictement supérieur)' },
  },
} as const

export function registerBannedParticipantsRoute(
  fastify: FastifyInstance,
  prisma: PrismaClient,
  requiredAuth: preValidationHookHandler,
) {
  fastify.get<{ Params: { id: string } }>(
    '/conversations/:id/participants/banned',
    {
      schema: {
        description: 'List the banned participants of a conversation (moderators and above), most recent ban first',
        tags: ['conversations', 'participants'],
        summary: 'List banned participants',
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string' } },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: { type: 'array', items: banniSchema },
            },
          },
          401: errorResponseSchema,
          403: errorResponseSchema,
          404: errorResponseSchema,
          500: errorResponseSchema,
        },
      },
      preValidation: [requiredAuth],
    },
    async (request, reply) => {
      const authRequest = request as UnifiedAuthRequest
      const verdict = await listerBannis({
        prisma,
        conversationIdentifier: request.params.id,
        currentUserId: authRequest.authContext.userId,
        platformRole: authRequest.authContext.registeredUser?.role,
      })
      if (verdict.genre === 'refus') return repondreAuRefus(reply, verdict)
      return sendSuccess(reply, verdict.donnees)
    },
  )
}
