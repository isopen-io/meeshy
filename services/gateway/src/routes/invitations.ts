import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { logError, logWarn } from '../utils/logger';
import { sendSuccess, sendBadRequest, sendNotFound, sendConflict, sendInternalError, sendError } from '../utils/response.js';
import { normalizeEmail } from '../utils/normalize';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../utils/recipient-language';
import { createInvitationRateLimitConfig } from '../middleware/rate-limit';
import { requireEmailVerification } from '../middleware/auth';
import { generateUniqueAffiliateToken } from './affiliate';
import { EngagementService } from '../services/engagement/EngagementService';
import { invitationOptOutUrl, isInvitationOptedOut } from '../services/referrals/emailInvitations';
import { invitationEmailLeft, invitationMailerOf, invitationUrlOf, registerSentInvitationRoutes } from './invitations-sent';

const sendEmailInvitationSchema = z.object({
  email: z.email(),
});

/**
 * Nom générique du jeton d'affiliation créé pour une invitation par e-mail
 * (#3691). Jamais l'adresse du destinataire : `AffiliateToken.name` est rendu
 * PUBLIQUEMENT par `GET /affiliate/validate/:token`, et quiconque reçoit ou
 * relaie le lien ne doit pas y lire l'adresse d'un tiers.
 */
const EMAIL_INVITATION_TOKEN_NAME = 'Invitation par e-mail';

export async function invitationRoutes(fastify: FastifyInstance) {
  fastify.post('/invitations/email', {
    // #6437 — inviter sort du compte vers quelqu'un qui n'est pas encore sur Meeshy.
    onRequest: [fastify.authenticate, requireEmailVerification],
    config: { rateLimit: createInvitationRateLimitConfig() },
    schema: {
      description: 'Send an email invitation to join Meeshy',
      tags: ['invitations'],
      summary: 'Send email invitation',
    },
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      // L'adresse est rognée et mise en minuscules AVANT la validation : « Ami@Exemple.fr  »
      // est la même personne que « ami@exemple.fr », et l'espace d'un copier-coller
      // n'est pas une adresse invalide.
      const body = (request.body ?? {}) as { email?: unknown };
      const { email } = sendEmailInvitationSchema.parse({
        email: typeof body.email === 'string' ? normalizeEmail(body.email) : body.email,
      });
      const userId = request.user!.userId;

      // Sans service d'e-mail, l'invitation ne partirait pas : on le dit au lieu de
      // répondre « envoyée », et on n'écrit rien (ni jeton, ni invitation).
      const emailService = invitationMailerOf(fastify);
      if (!emailService) {
        logWarn(fastify.log, 'EmailService not available, invitation refused');
        return sendError(reply, 503, "L'envoi d'e-mails est indisponible", { code: 'EMAIL_SERVICE_UNAVAILABLE' });
      }

      const user = await fastify.prisma.user.findUnique({
        where: { id: userId },
        select: { displayName: true, username: true, avatar: true, ...RECIPIENT_LANG_SELECT },
      });

      if (!user) {
        return sendNotFound(reply, 'Utilisateur non trouve', { code: 'USER_NOT_FOUND' });
      }

      const existingUser = await fastify.prisma.user.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
        select: { id: true },
      });

      if (existingUser) {
        return sendConflict(reply, 'Cet utilisateur est deja sur Meeshy', { code: 'USER_ALREADY_EXISTS' });
      }

      // #19207 — une adresse désinscrite ne reçoit plus d'invitation, de personne.
      if (await isInvitationOptedOut(fastify.prisma, email)) {
        return sendConflict(reply, 'Cette adresse ne souhaite plus recevoir d\'invitation', { code: 'INVITATION_OPTED_OUT' });
      }

      const senderName = user.displayName ?? user.username;

      // Relation d'invitation PERSISTÉE (#3691) : un jeton d'affiliation dédié
      // à cette invitation (usage unique) réutilise la page d'atterrissage et
      // le pipeline d'attribution existants (`/signup/affiliate/:token` →
      // `POST /affiliate/register`) plutôt que d'en bâtir un second — le lien
      // envoyé est donc TRACÉ (jeton unique par invitation) et mène à une page
      // qui EXISTE, au lieu du `/download` mort.
      const token = await generateUniqueAffiliateToken(fastify.prisma);
      const affiliateToken = await fastify.prisma.affiliateToken.create({
        data: {
          token,
          name: EMAIL_INVITATION_TOKEN_NAME,
          createdBy: userId,
          maxUses: 1,
        },
      });
      const invitation = await fastify.prisma.emailInvitation.create({
        data: {
          senderId: userId,
          email,
          affiliateTokenId: affiliateToken.id,
        },
      });

      const invitationUrl = invitationUrlOf(token);

      const left = await invitationEmailLeft(emailService, {
        to: email,
        senderName,
        senderAvatar: user.avatar,
        downloadUrl: invitationUrl,
        optOutUrl: invitationOptOutUrl(email),
        language: recipientLanguage(user, 'fr'),
      });
      if (!left) {
        await fastify.prisma.emailInvitation.delete({ where: { id: invitation.id } });
        await fastify.prisma.affiliateToken.delete({ where: { id: affiliateToken.id } });
        return sendError(reply, 503, "L'envoi d'e-mails est indisponible", { code: 'EMAIL_SERVICE_UNAVAILABLE' });
      }
      // `social.email_invite` (#8959) — seulement quand l'e-mail est PARTI :
      // une invitation restée en base sans envoi n'a invité personne.
      new EngagementService(fastify.prisma)
        .recordActivity(userId, 'social.email_invite')
        .catch((error: unknown) => logWarn(fastify.log, 'engagement social.email_invite failed', error));

      return sendSuccess(reply, { email, sentAt: new Date().toISOString(), invitationUrl }, { statusCode: 201 });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return sendBadRequest(reply, 'Adresse email invalide', { code: 'VALIDATION_ERROR' });
      }
      logError(fastify.log, 'Failed to send email invitation', error);
      return sendInternalError(reply, 'Erreur lors de l\'envoi de l\'invitation', { code: 'INTERNAL_ERROR' });
    }
  });

  await registerSentInvitationRoutes(fastify);
}
