import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { assessReportPriority } from '../../services/reports/reportPriority';
import { logError } from '../../utils/logger';
import { sendSuccess, sendInternalError, sendBadRequest, sendNotFound } from '../../utils/response';
import { getReportService } from '../../services/admin/report.service';
import { createCustomRateLimiter } from '../../utils/rate-limiter';
import { clientRateKey } from '../../utils/client-rate-key';
import { UnifiedAuthRequest } from '../../middleware/auth';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { capabilitiesSchema, identifiantCanonique, joindreLesMessages, piecesDuSignalement, reportCapabilities } from './attachedMessages';
import { verifierCible, type TypeSignale } from './target';

/**
 * `POST /reports` — signaler un contenu, niveau **S2** (#4155).
 *
 * ## Pourquoi cette adresse existe
 *
 * Le signalement vivait sous `/admin/reports`, avec `onRequest:
 * [fastify.authenticate]` et AUCUNE garde de rôle : c'était la seule route de
 * `routes/admin/` ouverte à un utilisateur ordinaire, et la seule route
 * d'administration que les trois clients appelaient.
 *
 * > **L'adresse mentait sur le privilège.** Toute règle d'infrastructure posée
 * > sur le préfixe `/admin` — liste blanche d'IP, WAF, journalisation
 * > renforcée — aurait CASSÉ le signalement sur les trois plateformes. Le
 * > piège ne se déclenche pas au moment où on l'écrit : il se déclenche le
 * > jour où quelqu'un durcit `/admin` en croyant ne toucher qu'à
 * > l'administration.
 *
 * ## Deux seuils, par APPELANT — aucun par cible, un signalement par paire
 *
 * `10/h user:<id>` et `30/h ip:<ip>` bornent l'APPELANT (anti-spam). Il n'y a
 * plus de seuil par CIBLE (#14110, contre-audit N2/N3) : un seuil par cible
 * jetait des signalements légitimes — celui d'une mineure, quatrième de l'heure
 * — et se laissait épuiser par l'auteur du contenu ; un refus distinct (429) ou
 * un accusé fabriqué disait au signalé qu'on l'avait signalé.
 *
 * Un signalant inscrit n'a qu'UN signalement ouvert par cible (#14627,
 * `ReportService.createReport`) : son doublon reçoit l'accusé de la ligne
 * existante, sans écriture. Plusieurs signalants d'une même cible écrivent
 * chacun leur ligne, et rien ne les regroupe à la lecture : la console liste
 * les lignes telles qu'elles sont.
 *
 * Signaler ce dont on est l'AUTEUR est refusé (`verifierCible`), avec le même
 * 404 qu'une cible introuvable. Une conversation n'a pas d'auteur : tout membre
 * actif la signale, y compris celui qui l'a ouverte ou en a hérité (#14626).
 *
 * ## L'identité du signalant ne vient jamais du corps
 *
 * `reporterName` était lu dans `request.body` alors que `reporterId` était
 * forcé à l'identité serveur : un inscrit signait donc son signalement d'un nom
 * qu'il choisissait. `reporterId` était par ailleurs un CHAMP MORT du schéma —
 * inatteignable, mais présent dans le contrat public, donc trompeur pour la
 * prochaine main. Les deux disparaissent du corps.
 *
 * ## Les messages joints (#26336, #19351)
 *
 * Le signalement s'écrit D'ABORD, ses pièces ensuite (`attachedMessages.ts`) :
 * une pièce refusée ne coûte jamais un signalement. Une application lit
 * `GET /reports/capabilities` avant de proposer d'en joindre.
 */

const creerSchema = z.object({
  reportedType: z.enum(['message', 'user', 'conversation', 'community', 'post', 'story', 'comment', 'sound']),
  reportedEntityId: z.string().min(1, "ID de l'entite requis").transform(identifiantCanonique),
  reportType: z.enum([
    'spam',
    'inappropriate',
    'harassment',
    'violence',
    'hate_speech',
    'fake_profile',
    'impersonation',
    'other',
  ]),
  reason: z.string().max(2000).optional(),
  ...piecesDuSignalement,
});

/**
 * L'accusé de réception d'un signalement — SEPT champs, délibérément : les six
 * de la ligne qu'on montre, et le nombre de messages qu'elle tient de cet envoi.
 *
 * `fast-json-stringify` retire tout ce que ce schéma ne DÉCLARE pas. C'est ici
 * une décision, pas un effet de bord : la ligne `Report` porte aussi
 * `reporterId`, `reporterName`, `moderatorId`, `moderatorNotes` et
 * `actionTaken`. Renvoyer les notes d'un modérateur à la personne qui vient de
 * signaler serait une fuite ; lui renvoyer sa propre identité est du poids
 * pour rien.
 *
 * Mesuré côté clients : iOS lit `data.id` (`ReportResponseData`), Android lit
 * `data.id` (`ReportAck`), le web JETTE la valeur de retour de ses six
 * méthodes. Aucun ne perd quoi que ce soit.
 */
export const reportResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    message: { type: 'string' },
    data: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        reportedType: { type: 'string' },
        reportedEntityId: { type: 'string' },
        reportType: { type: 'string' },
        status: { type: 'string' },
        createdAt: { type: 'string', format: 'date-time' },
        attachedMessages: { type: 'integer' },
      },
    },
  },
} as const;

/**
 * L'identité du signalant, telle que le SERVEUR la connaît.
 *
 * Un participant anonyme n'a pas de `userId` : il a l'identifiant de sa ligne
 * `Participant` (`anonymousUser.id`), et c'est par elle que sa participation à
 * une conversation se vérifie. L'ancienne route acceptait explicitement les
 * signalements anonymes ; les perdre au passage aurait été une régression
 * silencieuse.
 */
function signalant(request: FastifyRequest): { id?: string; participantId?: string; nom?: string } {
  const ctx = (request as UnifiedAuthRequest).authContext;
  return {
    id: ctx?.registeredUser?.id,
    participantId: ctx?.registeredUser?.id ? undefined : ctx?.anonymousUser?.id,
    nom: ctx?.registeredUser?.username ?? ctx?.anonymousUser?.username,
  };
}

/**
 * Le geste, écrit UNE fois — l'adresse historique `/admin/reports` le rejoue,
 * elle ne le recopie pas. Une copie porterait sa propre loi, et c'est
 * exactement ce que ce lot supprime.
 */
type Accuse = { id: string; reportedType: string; reportedEntityId: string; reportType: string; status: string; createdAt: Date; attachedMessages: number };

const accuse = (reply: FastifyReply, accuseDeReception: Accuse) =>
  sendSuccess(reply, accuseDeReception, { statusCode: 201, message: 'Signalement cree avec succes' });

export async function signaler(
  fastify: FastifyInstance,
  request: FastifyRequest,
  reply: FastifyReply
): Promise<unknown> {
  try {
    const { attachedMessageIds, attachedPeriod, declaredMessages, ...corps } = creerSchema.parse(request.body);
    const moi = signalant(request);
    const quiSignale = { userId: moi.id, participantId: moi.participantId };

    // La cible existe-t-elle, et pouvait-il l'atteindre ? Un signalement sur un
    // ObjectId inventé coûte le temps d'un modérateur à chaque fois.
    const verdict = await verifierCible({
      prisma: fastify.prisma,
      signalant: quiSignale,
      type: corps.reportedType as TypeSignale,
      entityId: corps.reportedEntityId,
    });

    if (!verdict.atteignable) {
      // Un seul message pour les deux refus : distinguer « n'existe pas » de
      // « pas d'accès » ferait de la route un oracle d'existence.
      return sendNotFound(reply, 'Contenu introuvable', {
        message: "Ce contenu n'existe pas ou n'est pas accessible",
      });
    }

    const priorite = await assessReportPriority(fastify.prisma, {
      reportedType: corps.reportedType,
      reportedEntityId: corps.reportedEntityId,
      reporterId: moi.id ?? null,
    });
    const rapport = await getReportService(fastify.prisma).createReport({
      reportedType: corps.reportedType,
      reportedEntityId: corps.reportedEntityId,
      reportType: corps.reportType,
      reporterId: moi.id,
      reporterName: moi.nom,
      reason: corps.reason,
      ...priorite,
    });
    const attachedMessages = await joindreLesMessages(fastify, request, {
      report: rapport,
      signalant: quiSignale,
      pieces: { attachedMessageIds, attachedPeriod, declaredMessages },
    });

    // #14110 (SEC-06, MIN-04) — le signalant ne reçoit que l'accusé : jamais la
    // priorité ni ses raisons (« mineur » dirait l'âge du signalé), y compris par
    // l'alias historique `/admin/reports`, qui ne déclare aucun schéma.
    const { id, reportedType, reportedEntityId, reportType, status, createdAt } = rapport;
    return accuse(reply, { id, reportedType, reportedEntityId, reportType, status, createdAt, attachedMessages });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return sendBadRequest(reply, 'Donnees invalides');
    }
    logError(fastify.log, 'Create report error:', error);
    return sendInternalError(reply, 'Erreur lors de la creation du signalement');
  }
}

const UNE_HEURE = 60 * 60 * 1000;

/**
 * Les deux limiteurs — construits ici, pour les DEUX adresses.
 *
 * Ce ne sont pas les OBJETS qui sont partagés (chaque plugin monte les siens)
 * mais les COMPTEURS : même préfixe, même clé, donc mêmes entrées Redis. C'est
 * ce qui empêche un appelant de doubler son quota en alternant entre l'adresse
 * neuve et l'alias historique. Sans Redis — tests, exécution locale — chaque
 * jeu compte pour lui : dit ici plutôt que subi en silence.
 */
export function limiteursDeSignalement(fastify: FastifyInstance) {
  const redis = fastify.redis ?? undefined;

  const parCompte = createCustomRateLimiter(
    {
      max: 10,
      windowMs: UNE_HEURE,
      keyPrefix: 'reports:u',
      message: 'Trop de signalements. Veuillez patienter avant de recommencer.',
      keyGenerator: (request) => {
        const id = (request as UnifiedAuthRequest).authContext?.registeredUser?.id;
        return id ? `user:${id}` : clientRateKey(request);
      },
    },
    redis
  );

  const parAdresse = createCustomRateLimiter(
    {
      max: 30,
      windowMs: UNE_HEURE,
      keyPrefix: 'reports:ip',
      message: 'Trop de signalements depuis ce reseau.',
      keyGenerator: clientRateKey,
    },
    redis
  );

  return [parCompte.middleware(), parAdresse.middleware()];
}

export async function reportCreationRoutes(fastify: FastifyInstance) {
  const debits = limiteursDeSignalement(fastify);

  fastify.get('/capabilities', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'What a report may carry on this server. S2 — any authenticated caller.',
      tags: ['reports'],
      summary: 'Read report capabilities',
      response: { 200: capabilitiesSchema, 401: errorResponseSchema, 500: errorResponseSchema },
      security: [{ bearerAuth: [] }],
    },
  }, async (_request, reply) => sendSuccess(reply, reportCapabilities()));

  fastify.post('/', {
    onRequest: [fastify.authenticate],
    preHandler: debits,
    schema: {
      description: 'Report a content or an account. S2 — any authenticated caller.',
      tags: ['reports'],
      summary: 'Create a report',
      response: {
        201: reportResponseSchema,
        400: errorResponseSchema,
        401: errorResponseSchema,
        404: errorResponseSchema,
        429: errorResponseSchema,
        500: errorResponseSchema,
      },
      security: [{ bearerAuth: [] }],
    },
  }, (request, reply) => signaler(fastify, request, reply));
}
