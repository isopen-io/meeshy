/**
 * UNE CITATION DONT L'IDENTIFIANT N'EST PAS UN ObjectId EST REFUSÉE PROPREMENT
 * (#22270).
 *
 * Mesuré en production le 2026-12-06 : `meeshy-gateway` a journalisé deux fois
 * `MessagingService Error handling message … Malformed ObjectID … "anike
 * yasmine"`, et l'expéditeur — l'agent — a reçu « Erreur interne lors de
 * l'envoi du message » au lieu d'un refus motivé. Aucun document `Message` ne
 * porte d'ObjectId malformé en base (0, lecture `reader`) : la valeur venait de
 * l'ENTRÉE.
 *
 * `admitAttachmentReply` passait `replyToId` à `findUnique` sans vérifier la
 * forme. Sa JUMELLE le faisait déjà — `admitStoryReply` (#7882), qui se décrit
 * elle-même comme « la jumelle exacte de #6601 », porte
 * `if (!isValidMongoId(storyReplyToId)) return { ok: false, reason:
 * STORY_NOT_FOUND }` depuis sa création. L'asymétrie était dans ce sens-là : la
 * copie portait la garde, la loi non.
 *
 * Et la garde manquait DEUX fois dans la même fonction — `attachmentId`, lu
 * quarante lignes plus bas, était tout aussi nu.
 *
 * ## Pourquoi un double qui JETTE
 *
 * Un double qui rend `null` sur un identifiant malformé fait passer ces
 * témoins au vert sans la garde : il répondrait « introuvable » là où Prisma
 * REFUSE. Le double ci-dessous reproduit le refus mesuré, et c'est lui qui rend
 * les témoins capables de tomber.
 *
 * @jest-environment node
 */
import { OPEN_HISTORY_READER, openHistoryPrisma } from '../../../__tests__/helpers/open-history-reader';
import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';
import { admitAttachmentReply } from '../attachmentReplyAdmission';

const CONVERSATION = '507f1f77bcf86cd799439011';
const MESSAGE = '507f1f77bcf86cd799439022';
const ATTACHMENT = '507f1f77bcf86cd799439033';

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

/** Ce que le connecteur MongoDB de Prisma fait d'un `where: { id }` malformé. */
const malformedObjectId = (id: string): never => {
  throw new Error(`Malformed ObjectID: invalid character 'x' was found at index 0 in the provided hex string: "${id}".`);
};

const reader = () => {
  const seen: string[] = [];
  const prisma = {
    ...openHistoryPrisma(),
    message: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        seen.push(`message:${where.id}`);
        if (!OBJECT_ID.test(where.id)) return malformedObjectId(where.id);
        return where.id === MESSAGE
          ? { id: MESSAGE, conversationId: CONVERSATION, createdAt: new Date(), deletedAt: null, messageType: 'text', metadata: null }
          : null;
      },
    },
    messageAttachment: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        seen.push(`attachment:${where.id}`);
        if (!OBJECT_ID.test(where.id)) return malformedObjectId(where.id);
        return where.id === ATTACHMENT ? { id: ATTACHMENT, messageId: MESSAGE, mimeType: 'image/jpeg' } : null;
      },
    },
  };
  return { prisma: prisma as never, seen };
};

const CITATION_NOT_CONFIRMED = 'La lecture n’a pas confirmé le message cité';

describe('une citation dont l’identifiant est malformé (#22270)', () => {
  it('refuse le message cité avec le motif d’une citation introuvable, sans interroger la base', async () => {
    const { prisma, seen } = reader();

    await expect(
      admitAttachmentReply(prisma, { conversationId: CONVERSATION, senderParticipantId: OPEN_HISTORY_READER.id, replyToId: 'anike yasmine' })
    ).resolves.toEqual({ ok: false, reason: CITATION_NOT_CONFIRMED });
    expect(seen).toEqual([]);
  });

  it('refuse la pièce citée dont l’identifiant est malformé, le message cité étant valide', async () => {
    const { prisma, seen } = reader();

    const verdict = await admitAttachmentReply(prisma, {
      conversationId: CONVERSATION, senderParticipantId: OPEN_HISTORY_READER.id,
      replyToId: MESSAGE,
      attachmentReplyTo: { attachmentId: 'photo de yasmine' },
    });

    expect(verdict.ok).toBe(false);
    expect(seen).toEqual([`message:${MESSAGE}`]);
  });

  it('ne refuse rien de ce qui est bien formé — la garde est une FORME, pas un filtre de plus', async () => {
    const { prisma } = reader();

    await expect(
      admitAttachmentReply(prisma, {
        conversationId: CONVERSATION, senderParticipantId: OPEN_HISTORY_READER.id,
        replyToId: MESSAGE,
        attachmentReplyTo: { attachmentId: ATTACHMENT },
      })
    ).resolves.toEqual({ ok: true, snapshot: { attachmentId: ATTACHMENT, kind: 'image' } });
  });

  it('un identifiant absent ou vide reste une absence de citation, jamais un refus', async () => {
    const { prisma, seen } = reader();

    await expect(admitAttachmentReply(prisma, { conversationId: CONVERSATION, senderParticipantId: OPEN_HISTORY_READER.id })).resolves.toEqual({ ok: true, snapshot: null });
    await expect(admitAttachmentReply(prisma, { conversationId: CONVERSATION, senderParticipantId: OPEN_HISTORY_READER.id, replyToId: '   ' })).resolves.toEqual({ ok: true, snapshot: null });
    expect(seen).toEqual([]);
  });
});

/**
 * LES TROIS TRANSPORTS PASSENT PAR CETTE LOI, ET C'EST TOUT CE QUE CES TÉMOINS
 * PROUVENT.
 *
 * Ce qu'ils PROUVENT : chacun des trois chemins d'envoi cite le site unique,
 * directement ou par `handleMessage`. Un lot qui retirerait la loi d'un
 * transport — pour « valider plus tôt », par exemple — les fait tomber.
 *
 * Ce qu'ils NE prouvent PAS : le comportement. Un balayage de source ne lit pas
 * ce que la loi REND ; c'est le `describe` ci-dessus qui l'atteste, une fois,
 * là où elle vit. Ils ne prouvent pas non plus qu'un transport FUTUR la citera
 * — une énumération ne porte jamais sa propre exhaustivité.
 *
 * La répartition des gardes au 2026-12-12, mesurée : le socket valide DÉJÀ la
 * forme en amont (`socket-event-schemas.ts`, `replyToId: mongoId.optional()`),
 * le schéma REST déclare `{ type: 'string' }` SANS motif, et le pont de l'agent
 * ne valide rien du tout — c'est lui qui a produit la valeur mesurée. La loi
 * est donc le seul endroit où la garde couvre les trois.
 */
describe('les trois transports d’envoi citent la loi de citation (#22270)', () => {
  const source = (relative: string): string => readFileSync(join(__dirname, '../../..', relative), 'utf8');

  it('la route REST hérite de la loi en remettant la citation à `handleMessage` (#26466)', () => {
    const route = source('routes/conversations/messages-send.ts');
    expect(route).toMatch(/const messageRequest = \{[^}]*\breplyToId,/);
    expect(route).toMatch(/^\s+attachmentReplyTo,$/m);
    expect(route).toContain('messagingService.handleMessage(');
  });

  it('le pipeline socket l’appelle aussi — `MessagingService.handleMessage`', () => {
    expect(source('services/messaging/MessagingService.ts')).toContain('await admitAttachmentReply(this.prisma, {');
  });

  it('le pont de l’agent hérite de la loi en passant par `handleMessage`', () => {
    expect(source('socketio/agent-response-bridge.ts')).toContain('deps.messagingService.handleMessage(request, senderParticipant.id)');
  });
});
