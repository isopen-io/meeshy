import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { Message } from '@meeshy/shared/types/index';
import type { MentionParticipant } from '@meeshy/shared/utils/mention-parser';
import { logger } from '../utils/logger';
import type { FileToUpload, UploadResult } from '../services/attachments';
import { resolveAgentIllustration, type ResolvedIllustration } from '../services/zmq-agent/agent-illustration';
import { agentMaySignAs } from './agent-author-guard';

/**
 * Pont entre une réponse de l'agent (ZMQ `agent:response`) et le pipeline de
 * messagerie. Extrait de `MeeshySocketIOManager` (#6192) : le manager délègue
 * ici et ne porte plus que le câblage.
 */

export type AgentResponsePayload = {
  type: 'agent:response';
  conversationId: string;
  asUserId: string;
  content: string;
  originalLanguage: string;
  replyToId?: string;
  mentionedUsernames?: string[];
  messageSource: 'agent';
  /** Article source d'un sujet lancé : son image Open Graph est jointe au message (#6192). */
  illustration?: { sourceUrl: string };
  metadata: { agentType: 'impersonator' | 'animator' | 'orchestrator'; roleConfidence: number; archetypeId?: string };
};

type AgentMessageRequest = {
  conversationId: string;
  content: string;
  originalLanguage: string;
  messageType: 'text';
  messageSource: 'agent';
  replyToId?: string;
  mentionedUserIds?: string[];
  attachmentIds?: readonly string[];
  isAnonymous: false;
  metadata: { source: 'api' };
};

export type AgentResponseBridgeDeps = {
  prisma: Pick<PrismaClient, 'participant'>;
  messagingService: {
    handleMessage(request: AgentMessageRequest, senderParticipantId: string): Promise<{ success: boolean; data?: unknown; error?: unknown }>;
  };
  mentionService: {
    extractMentionsWithParticipants(content: string, participants: MentionParticipant[]): string[];
    resolveUsernames(usernames: string[]): Promise<Map<string, { id: string }>>;
  };
  resolveUsernamesToIds(usernames: string[]): Promise<string[]>;
  attachmentService: { uploadFile(file: FileToUpload, userId: string): Promise<Pick<UploadResult, 'id'>> };
  resolveIllustration?: (sourceUrl: string) => Promise<ResolvedIllustration | null>;
  /** Budget global (résolution + téléversement), en ms. Défaut `ILLUSTRATION_BUDGET_MS` (#6198). */
  illustrationBudgetMs?: number;
  /** Le seul auteur qu'un message d'agent puisse porter (#24282) ; `null` tant que le compte n'existe pas. */
  officialAgentId(): Promise<string | null>;
  broadcastNewMessage(message: Message, conversationId: string): Promise<void>;
};

/**
 * Budget GLOBAL, tout compris (résolution de l'image + téléversement), au-delà
 * duquel le message part en texte plutôt que d'attendre (#6198). La file ZMQ
 * est traitée en série (`startListening`) : une source lente retarde toutes
 * les réponses suivantes, alors que le message d'agent n'est sur aucun chemin
 * utilisateur synchrone — un sujet lancé en retard ne vaut rien de plus qu'un
 * sujet lancé sans photo.
 *
 * `resolveAgentIllustration` borne déjà CHAQUE saut réseau (8 s par défaut,
 * jusqu'à 4 sauts pour la page comme pour l'image) mais rien ne borne leur
 * SOMME : ce budget est la seule garde sur le total.
 */
const ILLUSTRATION_BUDGET_MS = 10_000;

const BUDGET_EXCEEDED = Symbol('agent-illustration-budget-exceeded');

/**
 * Course contre une horloge : ne PAS annuler `work` — `resolveAgentIllustration`
 * n'expose aucun signal d'annulation, et l'appel abandonné reste borné par ses
 * propres délais de saut. Le perdant de la course reste résolu SANS écouteur
 * dédié : `Promise.race` lui attache déjà une réaction, donc son issue tardive
 * — succès ou rejet — ne produit jamais de rejet non observé (§ CLAUDE.md
 * « `void p` exige TOUJOURS `p.catch(...)` », qui ne s'applique qu'à une
 * promesse réellement détachée).
 */
function withBudget<T>(work: Promise<T>, budgetMs: number): Promise<T | typeof BUDGET_EXCEEDED> {
  const timeout = new Promise<typeof BUDGET_EXCEEDED>((resolve) => {
    const timer = setTimeout(() => resolve(BUDGET_EXCEEDED), budgetMs);
    timer.unref?.();
  });
  return Promise.race([work, timeout]);
}

async function conversationParticipantsForMention(
  prisma: AgentResponseBridgeDeps['prisma'],
  conversationId: string,
): Promise<MentionParticipant[]> {
  try {
    const participants = await prisma.participant.findMany({
      where: { conversationId, ...PARTICIPATION_VIVANTE, userId: { not: null } },
      select: {
        userId: true,
        displayName: true,
        user: { select: { id: true, username: true, displayName: true } },
      },
    });
    return participants
      .filter((p): p is typeof p & { user: NonNullable<typeof p.user> } => p.user !== null)
      .map((p) => ({
        userId: p.user.id,
        username: p.user.username,
        displayName: p.user.displayName ?? p.user.username,
      }));
  } catch {
    // Une lecture en échec rend la liste VIDE, et c'est SANS CONSÉQUENCE ici —
    // mais uniquement grâce à la garde `participants.length === 0` de
    // `resolveMentionedUserIds`, qui s'arrête AVANT le parseur. Voir la raison
    // écrite là-bas (#23587) : elle est la seule chose qui sépare ce chemin de
    // la méprise que le même vide produit sur le chemin des messages.
    return [];
  }
}

async function resolveMentionedUserIds(deps: AgentResponseBridgeDeps, response: AgentResponsePayload): Promise<string[] | undefined> {
  if (response.mentionedUsernames && response.mentionedUsernames.length > 0) {
    const ids = await deps.resolveUsernamesToIds(response.mentionedUsernames);
    return ids.length > 0 ? ids : undefined;
  }
  if (!response.content?.includes('@')) return undefined;
  const participants = await conversationParticipantsForMention(deps.prisma, response.conversationId);
  // CETTE GARDE N'EST PAS UNE OPTIMISATION (#23587) : elle est ce qui empêche
  // la MÉPRISE. Sans participants, le parseur passe en mode agnostique et rend
  // des handles bruts — `@Alice Dupont` devient `alice`, donc le membre dont le
  // username EST `alice`, un AUTRE que celui que l'agent nommait. Le même vide
  // couvre « conversation sans membre inscrit » et « lecture en échec », et
  // aucun des deux ne permet de distinguer un handle du premier mot d'un nom
  // d'affichage. Ne pas la retirer pour « faire marcher les @handle » : c'est
  // exactement l'échange que le chemin des messages a perdu.
  if (participants.length === 0) return undefined;
  const usernames = deps.mentionService.extractMentionsWithParticipants(response.content, participants);
  if (usernames.length === 0) return undefined;
  const userMap = await deps.mentionService.resolveUsernames(usernames);
  const resolved = [...userMap.values()].map((u) => u.id);
  return resolved.length > 0 ? resolved : undefined;
}

/**
 * L'image de l'article, téléversée par le compte de l'agent. Chaque étape
 * peut refuser (hôte, type, taille, signature du fichier) : on rend alors
 * `undefined` et le message part en texte — un sujet lancé sans photo vaut
 * mieux qu'un sujet jamais lancé.
 */
async function uploadIllustration(deps: AgentResponseBridgeDeps, response: AgentResponsePayload): Promise<readonly string[] | undefined> {
  const sourceUrl = response.illustration?.sourceUrl;
  if (!sourceUrl) return undefined;
  const budgetMs = deps.illustrationBudgetMs ?? ILLUSTRATION_BUDGET_MS;
  const startedAt = Date.now();
  try {
    const resolve = deps.resolveIllustration ?? ((url: string) => resolveAgentIllustration({ sourceUrl: url }));
    const work = (async (): Promise<readonly string[] | undefined> => {
      const resolved = await resolve(sourceUrl);
      if (!resolved) return undefined;
      const uploaded = await deps.attachmentService.uploadFile(
        { buffer: resolved.buffer, filename: resolved.filename, mimeType: resolved.mimeType, size: resolved.buffer.length },
        response.asUserId,
      );
      return [uploaded.id];
    })();
    const result = await withBudget(work, budgetMs);
    if (result === BUDGET_EXCEEDED) {
      logger.warn(`[Agent] Illustration budget exceeded (${budgetMs}ms) — conv=${response.conversationId} source=${sourceUrl}`);
      return undefined;
    }
    return result;
  } catch (error) {
    logger.warn(`[Agent] Illustration abandonnée (${Date.now() - startedAt}ms) — conv=${response.conversationId} source=${sourceUrl}`, error);
    return undefined;
  }
}

/** Rend l'identifiant du message publié, `null` si rien ne l'a été. Ne lève jamais. */
export async function handleAgentResponse(deps: AgentResponseBridgeDeps, response: AgentResponsePayload): Promise<string | null> {
  try {
    const signable = await agentMaySignAs({
      officialAgentId: () => deps.officialAgentId(),
      asUserId: response.asUserId,
      kind: 'response',
      conversationId: response.conversationId,
    });
    if (!signable) return null;

    const mentionedUserIds = await resolveMentionedUserIds(deps, response);
    const attachmentIds = await uploadIllustration(deps, response);

    // Le pipeline attend un Participant.id, pas un User.id : le résoudre ici
    // évite son repli DEPRECATED (requête supplémentaire + log d'erreur).
    const senderParticipant = await deps.prisma.participant.findFirst({
      where: { userId: response.asUserId, conversationId: response.conversationId, isActive: true },
      select: { id: true },
    });
    if (!senderParticipant) {
      logger.warn(`[Agent] No active participant for userId=${response.asUserId} in conv=${response.conversationId}`);
      return null;
    }

    const messageRequest: AgentMessageRequest = {
      conversationId: response.conversationId,
      content: response.content,
      originalLanguage: response.originalLanguage,
      messageType: 'text',
      messageSource: 'agent',
      replyToId: response.replyToId,
      mentionedUserIds,
      ...(attachmentIds ? { attachmentIds } : {}),
      isAnonymous: false,
      metadata: { source: 'api' },
    };

    // #19956 — depuis que l'échec de liaison d'une pièce fait ÉCHOUER l'envoi,
    // la loi suppose un appelant qui REJOUE. Des trois producteurs
    // d'`attachmentIds`, celui-ci est le seul à ne pas en avoir : ni outbox,
    // ni `clientMessageId`, ni file. Sans ce repli, une illustration qui ne se
    // lie pas ne coûtait que l'illustration ; elle coûterait désormais la
    // RÉPONSE ENTIÈRE de l'agent, texte compris, et personne ne la
    // redemanderait. On rejoue donc une fois SANS l'illustration : l'agent
    // parle, dégradé, plutôt que de se taire.
    //
    // #22270 — la CITATION est le second champ que l'agent peut se tromper à
    // produire, et il l'a fait : mesuré en production le 2026-12-06, un
    // `replyToId` égal à un NOM (« anike yasmine ») faisait lever le
    // connecteur Mongo, et la réponse entière était perdue. La forme est
    // désormais refusée proprement en amont (`admitAttachmentReply`), ce qui
    // change l'exception en refus motivé et ne change rien au fait que
    // l'agent SE TAISAIT. Même décision, donc, et UN seul mécanisme : valider
    // la forme ici ne couvrirait que l'identifiant malformé, pendant qu'une
    // citation supprimée, portée par une autre conversation ou interdite
    // (avis de capture) perdrait encore la réponse. Le rejeu couvre les
    // quatre.
    //
    // L'ordre est celui du moins coûteux d'abord — perdre l'image avant de
    // perdre le fil de la conversation — et les pertes se CUMULENT : un rejeu
    // qui échoue encore n'a pas prouvé que ce qu'il venait de retirer était
    // innocent. Aucun seau de débit n'est en jeu (le pont appelle le service,
    // pas le handler socket), et un envoi refusé n'écrit rien : le coût d'un
    // rejeu est en lectures, borné à deux par réponse.
    const degradations: ReadonlyArray<{ readonly perdu: string; readonly sans: (request: AgentMessageRequest) => AgentMessageRequest }> = [
      ...(attachmentIds ? [{ perdu: 'illustration', sans: ({ attachmentIds: _dropped, ...rest }: AgentMessageRequest) => rest }] : []),
      ...(messageRequest.replyToId ? [{ perdu: 'citation', sans: ({ replyToId: _dropped, ...rest }: AgentMessageRequest) => rest }] : []),
    ];

    let request = messageRequest;
    let result = await deps.messagingService.handleMessage(request, senderParticipant.id);
    for (const { perdu, sans } of degradations) {
      // Sans texte, la dégradation ne laisserait RIEN à dire : mieux vaut se taire.
      if ((result.success && result.data) || !response.content) break;
      logger.warn(`[Agent] envoi refusé — rejeu sans ${perdu}, conv=${response.conversationId}`, { reason: result.error });
      request = sans(request);
      result = await deps.messagingService.handleMessage(request, senderParticipant.id);
    }
    if (!result.success || !result.data) {
      logger.error(`[Agent] handleMessage failed — conv=${response.conversationId}`, result.error);
      return null;
    }

    // Notifications et traduction partent déjà de handleMessage ; ici on diffuse aux membres.
    const saved = result.data as Message & { createdAt: Date };
    const messageWithTimestamp = { ...saved, timestamp: saved.createdAt } as Message;
    await deps.broadcastNewMessage(messageWithTimestamp, response.conversationId);

    logger.info(`[Agent] Response sent — conv=${response.conversationId} user=${response.asUserId} type=${response.metadata.agentType} msgId=${saved.id}${attachmentIds ? ' illustrated' : ''}`);
    return saved.id;
  } catch (error) {
    logger.error('[Agent] handleAgentResponse error:', error);
    return null;
  }
}
