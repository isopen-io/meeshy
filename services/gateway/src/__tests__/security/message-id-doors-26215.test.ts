/**
 * #26215 — L'INVENTAIRE des portes qui reçoivent l'identifiant d'un message : routes, schémas validés, corps et
 * requêtes typés, événements socket. Chacune déclare la garde qui juge l'historique du lecteur, ou la raison de s'en
 * passer. Une porte neuve non déclarée rougit ; une porte déclarée dont la garde a disparu aussi.
 *
 * Porte neuve ? Poser `messageOpenedByHistory` (ou `readerMayReadMessage` si elle SERT le contenu) avant ses propres
 * règles, répondre à un refus ce qu'elle répond à un identifiant inconnu, puis la déclarer ici. Ce que chaque porte
 * répond réellement est mesuré par `message-id-text-26215.test.ts`, `message-id-gestures-26215.test.ts` et `quote-history-floor-reads-26215.test.ts`.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const SRC = path.resolve(__dirname, '../..');
const EVENT_MAPS = path.resolve(SRC, '../../../packages/shared/types/socketio-events/event-maps.ts');

/** Les énoncés du droit de lire. Une déclaration qui nomme autre chose est refusée. */
const LAWS = [
  'messageOpenedByHistory', 'openedByHistory', 'idsOpenedByHistory', 'hiddenFromMember',
  'readerMayReadMessage', 'readerMayReadMessages', 'readerParticipationForMessage',
  'loadMessageReadableByReader', 'loadMessageReadableByParticipant',
  'resolveAttachmentReadVerdict', 'loadHistoryFloor', 'loadReaderHistoryFloor', 'applyHistoryFloor', 'readingWindowOf',
] as const;
type Law = (typeof LAWS)[number];

/**
 * `at` : `fichier` ou `fichier#fonction` où la loi est employée (absent : le segment de la porte). `via` : ce que la
 * porte appelle pour y arriver, cherché dans son segment, ou dans `from` quand la porte n'en a pas.
 */
type Guarded = { readonly law: Law; readonly at?: string; readonly via?: string; readonly from?: string };
type Exempt = { readonly exempt: string };
type Declaration = Guarded | Exempt;

const OWN_UNDO = 'ne défait que la ligne du lecteur, et rend la même réponse sans cette ligne';
const SHAPE: Exempt = { exempt: 'une FORME : la porte qui la valide est déclarée avec sa route ou son événement' };
const AROUND: Guarded = { law: 'applyHistoryFloor', at: 'routes/conversations/messages-cursor-window.ts' };
const THREAD_FILTER: Exempt = { exempt: 'un filtre : la page ne sert que des réponses au-dessus du plancher, sans le message désigné ni sa citation' };
const reply = (from: string): Guarded => ({ law: 'openedByHistory', at: 'services/messaging/attachmentReplySnapshot.ts#admitAttachmentReply', via: 'admitAttachmentReply', from });
const SERVICE = 'services/messaging/MessagingService.ts';
const REST_SEND = 'routes/conversations/messages-send.ts';
const FORWARD: Guarded = { law: 'loadMessageReadableByParticipant', at: 'services/messaging/forwardAdmission.ts', via: 'admitMessageForward', from: SERVICE };
const OWN_COPY: Exempt = { exempt: 'seul l’AUTEUR recopie ses pièces (`copyAttachmentsFromMessage`) ; tout autre cas rend le même refus' };
const translation = (from: string): Guarded => ({ law: 'loadMessageReadableByReader', at: 'services/messaging/translationReadGate.ts#readerMayTranslateMessage', via: 'readerMayTranslateMessage', from });
const socketReaction = (gesture: string): Guarded => ({ law: 'messageOpenedByHistory', at: 'socketio/handlers/ReactionHandler.ts#_resolveReactor', via: '_resolveReactor', from: `socketio/handlers/ReactionHandler.ts#${gesture}` });
const ATTACHMENT_REACTION: Guarded = { law: 'messageOpenedByHistory', at: 'socketio/utils/participant-resolver.ts#resolveParticipantFromMessage', via: 'resolveParticipantFromMessage', from: 'socketio/handlers/AttachmentReactionHandler.ts#_apply' };
const RECEIPTS: Guarded = { law: 'loadReaderHistoryFloor', at: 'routes/conversations/receipts.ts' };
const POLL: Guarded = { law: 'messageOpenedByHistory', at: 'routes/conversations/polls.ts#admitPoll', via: 'admitPoll' };
/** Une pièce désignée par son identifiant suit le message qui la porte. */
const PIECE_BYTES: Guarded = { law: 'loadHistoryFloor', at: 'services/attachments/attachmentReadVerdict.ts#memberReadVerdict', via: 'resolveAttachmentReadVerdict' };
/** Ses octets par identifiant : la même loi, que `resolveAttachmentBytesVerdict` complète pour le fond d'une conversation. */
const PIECE_FILE: Guarded = { ...PIECE_BYTES, via: 'resolveAttachmentBytesVerdict' };
const PIECE_DETAIL: Guarded = { law: 'loadHistoryFloor', at: 'routes/attachments/metadata.ts#attachmentDetailReader', via: 'attachmentDetailReader' };
const VOICE_TRANSLATION: Guarded = { law: 'resolveAttachmentReadVerdict', at: 'routes/voice/translation.ts#ensureVoiceAttachmentAccessible' };
const OWN_UPLOAD: Exempt = { exempt: 'une pièce que l’appelant a lui-même téléversée ; toute autre rend la réponse d’une pièce inconnue' };
const REPLIED_PIECE = reply(REST_SEND);
const PAGE_CURSOR: Exempt = { exempt: 'un curseur, qui ne sert pas ce qu’il désigne ; pas encore résolu dans les bornes de sa page : #26252' };
const REPORT_PIECE: Guarded = { law: 'readingWindowOf', at: 'services/evidence/reportEvidence.ts', via: 'joindreLesMessages', from: 'routes/reports/index.ts' };
const VOICE_ANALYSIS: Guarded = { law: 'resolveAttachmentReadVerdict', at: 'routes/voice-analysis.ts#lookupVoice', via: 'lookupVoice' };
/** Modifier et supprimer : le plancher se juge dans l'admission partagée, avant tout rôle ; sa date y est un champ exigé. */
const EDIT: Guarded = { law: 'hiddenFromParticipation', at: 'services/messaging/messageEditAdmission.ts#readLiveMembership', via: 'admitMessageEdit' };
const DELETE: Guarded = { law: 'hiddenFromParticipation', at: 'services/messaging/messageDeleteAdmission.ts#admitMessageDelete', via: 'admitMessageDelete' };

const ROUTES: Readonly<Record<string, Declaration>> = {
  'routes/conversations/messages-advanced-delete.ts DELETE /conversations/:id/messages/:messageId': DELETE,
  'routes/conversations/messages-advanced-edit.ts PUT /conversations/:id/messages/:messageId': EDIT,
  'routes/conversations/messages-advanced-edit.ts PATCH /messages/:messageId': EDIT,
  'routes/conversations/messages-pin.ts PUT /conversations/:id/messages/:messageId/pin': { law: 'openedByHistory' },
  'routes/conversations/messages-pin.ts DELETE /conversations/:id/messages/:messageId/pin': { law: 'openedByHistory' },
  'routes/conversations/messages-view-once.ts POST /conversations/:id/messages/:messageId/consume': { law: 'openedByHistory' },
  'routes/conversations/polls.ts GET /conversations/:id/messages/:messageId/poll': POLL,
  'routes/conversations/polls.ts PUT /conversations/:id/messages/:messageId/poll/vote': POLL,
  'routes/conversations/polls.ts DELETE /conversations/:id/messages/:messageId/poll/vote': POLL,
  'routes/conversations/polls.ts POST /conversations/:id/messages/:messageId/poll/close': POLL,
  'routes/conversations/threads.ts GET /conversations/:id/threads/:messageId': { law: 'applyHistoryFloor' },
  'routes/me/starred-messages.ts PUT /starred-messages/:messageId': { law: 'readerParticipationForMessage', at: 'services/messaging/messageStars/MessageStarWriter.ts', via: 'writer.star' },
  'routes/me/starred-messages.ts DELETE /starred-messages/:messageId': { exempt: OWN_UNDO },
  'routes/mentions.ts GET /mentions/messages/:messageId': { law: 'loadReaderHistoryFloor' },
  'routes/message-read-status.ts GET /messages/:messageId/read-status': RECEIPTS,
  'routes/message-read-status.ts POST /conversations/:conversationId/messages/:messageId/delivery-receipt': RECEIPTS,
  'routes/messages-reads.ts GET /messages/:messageId': { law: 'loadHistoryFloor' },
  'routes/messages-reads.ts GET /messages/:messageId/translations': { law: 'readerMayReadMessage' },
  'routes/messages-reads.ts GET /messages/:messageId/status-details': { law: 'loadReaderHistoryFloor' },
  'routes/messages-writes.ts PUT /messages/:messageId': EDIT,
  'routes/messages-writes.ts DELETE /messages/:messageId': DELETE,
  'routes/messages-writes.ts POST /attachments/:attachmentId/status': { law: 'openedByHistory' },
  'routes/messages-reads.ts GET /attachments/:attachmentId/status-details': { law: 'loadReaderHistoryFloor' },
  'routes/attachments/download.ts GET /attachments/:attachmentId': PIECE_FILE,
  'routes/attachments/download.ts GET /attachments/:attachmentId/thumbnail': PIECE_FILE,
  'routes/attachments/translation.ts POST /attachments/:attachmentId/translate': PIECE_BYTES,
  'routes/attachments/translation.ts POST /attachments/:attachmentId/transcribe': PIECE_BYTES,
  'routes/attachments/metadata.ts GET /attachments/:attachmentId/metadata': PIECE_DETAIL,
  'routes/attachments/metadata.ts GET /attachments/:attachmentId/subtitles/:lang': PIECE_DETAIL,
  'routes/attachments/metadata.ts DELETE /attachments/:attachmentId': { law: 'hiddenFromMember' },
  'routes/voice-analysis.ts POST /attachments/:attachmentId/analysis': VOICE_ANALYSIS,
  'routes/voice-analysis.ts GET /attachments/:attachmentId/analysis': VOICE_ANALYSIS,
  'routes/reactions.ts DELETE /reactions/:messageId/:emoji': { law: 'messageOpenedByHistory' },
  'routes/reactions.ts GET /reactions/:messageId': { law: 'openedByHistory' },
  'routes/user-deletions.ts DELETE /messages/:messageId/delete-for-me': { law: 'openedByHistory', at: 'routes/user-deletions.ts#messageDeleteForMeHandler', via: 'messageDeleteForMeHandler' },
  'routes/user-deletions.ts DELETE ${basePath}/messages/:messageId/delete-for-me': { law: 'openedByHistory', at: 'routes/user-deletions.ts#messageDeleteForMeHandler', via: 'messageDeleteForMeHandler' },
  'routes/user-deletions.ts POST /messages/:messageId/restore-for-me': { exempt: OWN_UNDO },
  'routes/user-deletions.ts POST ${basePath}/messages/:messageId/restore-for-me': { exempt: OWN_UNDO },
};

const FIELDS: Readonly<Record<string, Declaration>> = {
  'routes/calls-recording.ts discardUpload.attachmentId': OWN_UPLOAD,
  'routes/calls-recording.ts request.attachmentId': OWN_UPLOAD,
  'routes/conversations/messages-send.ts SendMessageBodySchema.attachmentId': REPLIED_PIECE,
  'routes/conversations/messages-send.ts SendMessageBodySchema.attachmentIds': OWN_UPLOAD,
  'routes/conversations/types.ts SendMessageBody.attachmentId': REPLIED_PIECE,
  'routes/conversations/types.ts SendMessageBody.attachmentIds': OWN_UPLOAD,
  'routes/posts/types.ts CreateCommentSchema.attachmentIds': OWN_UPLOAD,
  'routes/posts/types.ts PublishAttachmentSchema.attachmentId': { law: 'openedByHistory', at: 'routes/posts/core.ts' },
  'routes/voice-analysis.ts AnalyzeAttachmentsBatchBody.attachmentId': VOICE_ANALYSIS,
  'routes/voice/translation.ts request.attachmentId': VOICE_TRANSLATION,
  'validation/call-recording-schemas.ts callRecordingLinkSchema.attachmentId': SHAPE,
  'validation/forwarded-attachments.ts FORWARDED_ATTACHMENT_IDS_SHAPE.forwardedAttachmentIds': SHAPE,
  'validation/messages-schemas.ts AttachmentParamsSchema.attachmentId': SHAPE,
  'validation/socket-event-schemas.ts SocketAttachmentReactionAddSchema.attachmentId': SHAPE,
  'validation/socket-event-schemas.ts SocketAttachmentReactionRemoveSchema.attachmentId': SHAPE,
  'validation/socket-event-schemas.ts SocketMessageSendWithAttachmentsSchema.attachmentIds': SHAPE,
  'validation/socket-event-schemas.ts attachmentReplyToSchema.attachmentId': SHAPE,
  'routes/attachments/types.ts UploadTextBody.messageId': { law: 'messageOpenedByHistory', at: 'routes/attachments/upload.ts' },
  'routes/attachments/upload.ts request.messageId': { law: 'messageOpenedByHistory', at: 'routes/attachments/upload.ts' },
  'routes/conversations/messages-after-read.ts ConsumeAfterReadBodySchema.messageIds': { law: 'idsOpenedByHistory', at: 'routes/conversations/messages-after-read.ts' },
  'routes/conversations/messages-after-read.ts request.messageIds': { law: 'idsOpenedByHistory', at: 'routes/conversations/messages-after-read.ts' },
  'routes/conversations/messages-list.ts request.around': AROUND,
  'routes/conversations/messages-list.ts request.replyToId': THREAD_FILTER,
  'routes/conversations/messages-send.ts SendMessageBodySchema.copyAttachmentsFromMessageId': OWN_COPY,
  'routes/conversations/messages-send.ts SendMessageBodySchema.forwardedFromId': FORWARD,
  'routes/conversations/messages-send.ts SendMessageBodySchema.replyToId': reply(REST_SEND),
  'routes/conversations/receipts-contracts.ts ReadStatusesAliasQuery.messageIds': RECEIPTS,
  'routes/conversations/receipts-contracts.ts ReceiptsQuery.messageIds': RECEIPTS,
  'routes/conversations/shared-translations.ts request.messageIds': { law: 'readerMayReadMessages', at: 'routes/conversations/shared-translations.ts' },
  'routes/conversations/types.ts MessagesQuery.around': AROUND,
  'routes/conversations/types.ts MessagesQuery.replyToId': THREAD_FILTER,
  'routes/conversations/types.ts SendMessageBody.copyAttachmentsFromMessageId': OWN_COPY,
  'routes/conversations/types.ts SendMessageBody.forwardedAttachmentIds': FORWARD,
  'routes/conversations/types.ts SendMessageBody.forwardedFromId': FORWARD,
  'routes/conversations/types.ts SendMessageBody.replyToId': reply(REST_SEND),
  'routes/me/starred-messages.ts StarParamsRequest.messageId': SHAPE,
  'routes/reactions.ts AddReactionBody.messageId': { law: 'messageOpenedByHistory', at: 'routes/reactions.ts' },
  'routes/reactions.ts request.messageId': { law: 'messageOpenedByHistory', at: 'routes/reactions.ts' },
  'routes/reports/attachedMessages.ts piecesDuSignalement.attachedMessageIds': REPORT_PIECE,
  'routes/reports/attachedMessages.ts texteRecopie.messageId': REPORT_PIECE,
  'routes/tracking-links/types.ts createTrackingLinkSchema.messageId': { exempt: 'une étiquette rangée avec le lien suivi de l’appelant : aucun message n’est lu' },
  'routes/translation-non-blocking.ts TranslateRequestSchema.message_id': translation('routes/translation-non-blocking.ts'),
  'routes/translation-non-blocking.ts TranslateRequest.message_id': translation('routes/translation-non-blocking.ts'),
  'routes/translation.ts TranslateRequestSchema.message_id': translation('routes/translation.ts'),
  'routes/translation.ts TranslateRequest.messageId': translation('routes/translation.ts'),
  'routes/user-deletions.ts request.messageIds': { law: 'idsOpenedByHistory', at: 'routes/user-deletions.ts#messagesBulkDeleteForMeHandler' },
  'routes/voice-analysis.ts AnalyzeAttachmentsBatchBody.messageId': { exempt: 'accepté puis ignoré : le message est celui de la pièce' },
  'validation/mentions-schemas.ts MessageIdParamSchema.messageId': SHAPE,
  'validation/message-read-status-schemas.ts DeliveryReceiptParamsSchema.messageId': SHAPE,
  'validation/message-read-status-schemas.ts MessageIdParamSchema.messageId': SHAPE,
  'validation/message-read-status-schemas.ts ReadStatusesQuerySchema.messageIds': RECEIPTS,
  'validation/messages-schemas.ts MarkReadBodySchema.caughtUpToMessageId': RECEIPTS,
  'validation/messages-schemas.ts MarkReadBodySchema.messageIds': RECEIPTS,
  'validation/messages-schemas.ts MessageParamsSchema.messageId': SHAPE,
  'validation/notification-schemas.ts CreateNotificationSchema.messageId': { exempt: 'schéma qu’aucune route n’emploie' },
  'validation/socket-event-schemas.ts SocketAttachmentReactionAddSchema.messageId': SHAPE,
  'validation/socket-event-schemas.ts SocketAttachmentReactionRemoveSchema.messageId': SHAPE,
  'validation/socket-event-schemas.ts SocketMessageDeleteSchema.messageId': SHAPE,
  'validation/socket-event-schemas.ts SocketMessageEditSchema.messageId': SHAPE,
  'validation/socket-event-schemas.ts SocketMessageSendSchema.copyAttachmentsFromMessageId': SHAPE,
  'validation/socket-event-schemas.ts SocketMessageSendSchema.forwardedFromId': SHAPE,
  'validation/socket-event-schemas.ts SocketMessageSendSchema.replyToId': SHAPE,
  'validation/socket-event-schemas.ts SocketMessageSendWithAttachmentsSchema.forwardedFromId': SHAPE,
  'validation/socket-event-schemas.ts SocketMessageSendWithAttachmentsSchema.replyToId': SHAPE,
  'validation/socket-event-schemas.ts SocketReactionAddSchema.messageId': SHAPE,
  'validation/socket-event-schemas.ts SocketReactionRemoveSchema.messageId': SHAPE,
  'validation/socket-event-schemas.ts SocketTranslationRequestSchema.messageId': SHAPE,
};

const SOCKET: Readonly<Record<string, Declaration>> = {
  'ATTACHMENT_REACTION_ADD.attachmentId': ATTACHMENT_REACTION,
  'ATTACHMENT_REACTION_REMOVE.attachmentId': ATTACHMENT_REACTION,
  'MESSAGE_SEND_WITH_ATTACHMENTS.attachmentIds': OWN_UPLOAD,
  'TOGETHER_INVITE.attachmentId': { exempt: 'pas encore alignée sur les droits du message : #19756' },
  'ATTACHMENT_REACTION_ADD.messageId': ATTACHMENT_REACTION,
  'ATTACHMENT_REACTION_REMOVE.messageId': ATTACHMENT_REACTION,
  'MESSAGE_CAPTURE_DETECTED.messageIds': { law: 'readerMayReadMessages', at: 'services/messaging/contentCaptureNotices.ts' },
  'MESSAGE_DELETE.messageId': { ...DELETE, from: 'socketio/handlers/MessageHandler.ts#handleMessageDelete' },
  'MESSAGE_EDIT.messageId': { ...EDIT, from: 'socketio/handlers/MessageHandler.ts#handleMessageEdit' },
  'MESSAGE_SEND.attachmentReplyTo.attachmentId': reply(SERVICE),
  'MESSAGE_SEND.forwardedAttachmentIds': FORWARD,
  'MESSAGE_SEND_WITH_ATTACHMENTS.attachmentReplyTo.attachmentId': reply(SERVICE),
  'MESSAGE_SEND_WITH_ATTACHMENTS.forwardedAttachmentIds': FORWARD,
  'MESSAGE_SEND.copyAttachmentsFromMessageId': OWN_COPY,
  'MESSAGE_SEND.forwardedFromId': FORWARD,
  'MESSAGE_SEND.replyToId': reply(SERVICE),
  'MESSAGE_SEND_WITH_ATTACHMENTS.forwardedFromId': FORWARD,
  'MESSAGE_SEND_WITH_ATTACHMENTS.replyToId': reply(SERVICE),
  'REACTION_ADD.messageId': socketReaction('handleReactionAdd'),
  'REACTION_REMOVE.messageId': socketReaction('handleReactionRemove'),
  'REACTION_REQUEST_SYNC(messageId)': socketReaction('handleReactionSync'),
  'REQUEST_TRANSLATION.messageId': translation('socketio/MeeshySocketIOManager.ts#_handleTranslationRequest'),
};

/** #26356 — le fichier d'un fond, le mien ou celui de tous : une seule garde. */
const BACKGROUND_FILE: Guarded = { law: 'readerMayReadMessage', at: 'services/appearance/backgroundMediaGuard.ts#sentPieceReadable' };

/** Les portes dont le champ ne NOMME ni un message ni une pièce, ou que porte un schéma partagé : le relevé ne les voit pas, leur garde se vérifie ici. */
const UNNAMED: Readonly<Record<string, Declaration>> = {
  'POST /reports reportedEntityId': { law: 'readingWindowOf', at: 'routes/reports/target.ts' },
  'POST /reports attachedPeriod.conversationId': REPORT_PIECE,
  'PUT /user-preferences/conversations/:conversationId appearance.background.attachmentId': { ...BACKGROUND_FILE, via: 'validateConversationAppearance', from: 'routes/conversation-preferences.ts' },
  'PUT|PATCH /conversations/:id sharedBackground.background.attachmentId': { ...BACKGROUND_FILE, via: 'decideSharedBackground', from: 'routes/conversations/core-lifecycle.ts' },
  'GET /attachments/file/* adresse signée': { law: 'loadHistoryFloor', at: 'services/attachments/attachmentReadVerdict.ts#memberReadVerdict', via: 'resolveSignedReaderVerdict', from: 'services/attachments/readerFileGate.ts' },
  'GET /attachments/search cursor': PAGE_CURSOR,
  'médias et liens partagés cursor': PAGE_CURSOR,
  'routes/links/types.ts attachments': { exempt: 'accepté puis ignoré : aucune route d’envoi par lien ne lit ce champ' },
};

const isSource = (name: string) => name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts');
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(full);
    return isSource(entry.name) ? [full] : [];
  });

/** Sans commentaires : une garde nommée en prose ne garde rien. */
const code = (file: string): string =>
  readFileSync(path.join(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');

/** `clientMessageId` n'y est pas : c'est l'identifiant que l'appelant donne à SON envoi. */
const FIELD = '(?!clientMessageId)(?:\\w*[mM]essageIds?|message_ids?|replyToId|forwardedFromId|around|\\w*[aA]ttachmentIds?)';

type RouteDoor = { readonly key: string; readonly segment: string };

function routeDoors(file: string, text: string): RouteDoor[] {
  const verbs = [...text.matchAll(/\b(?:fastify|app|server)\.(get|put|post|patch|delete|route|all)\b/g)];
  return [...text.matchAll(/[`'"]((?:\/|\$\{)[^`'"\n]*:(?:messageId|attachmentId)\b[^`'"\n]*)[`'"]/g)].flatMap((url) => {
    const before = verbs.filter((verb) => verb.index < url.index).at(-1);
    const next = verbs.find((verb) => verb.index > url.index);
    return [{ key: `${file} ${(before?.[1] ?? '?').toUpperCase()} ${url[1]}`, segment: text.slice(url.index, next?.index) }];
  });
}

function fieldDoors(file: string, text: string): string[] {
  const owner = (index: number) => [...text.slice(0, index).matchAll(/\b(?:const|let|function|interface|type)\s+(\w+)/g)].at(-1)?.[1] ?? '?';
  const all = (pattern: string) => [...text.matchAll(new RegExp(pattern, 'g'))];
  const named = (body: string) => [...body.matchAll(new RegExp(`(?<=^|[\\s;,{])(${FIELD})\\??\\s*:`, 'g'))].map((match) => match[1]);
  return [
    ...all(`\\b(${FIELD})\\??:\\s*(?:z\\s*\\.|(?:CommonSchemas\\.)?mongoId|objectId)`).map((match) => `${file} ${owner(match.index)}.${match[1]}`),
    ...all('\\b(?:interface|type)\\s+(\\w*(?:Body|Query|Querystring|Request))\\b[^{;]*\\{([^\\n]*\\}[ \\t;]*(?=\\n)|[\\s\\S]*?\\n\\})').flatMap((match) => named(match[2] ?? '').map((name) => `${file} ${match[1]}.${name}`)),
    ...all('\\b(?:Querystring|Body)\\s*:\\s*\\{([^{}]*)\\}').flatMap((match) => named(match[1] ?? '').map((name) => `${file} request.${name}`)),
    ...all('\\{([^{}]*)\\}\\s*=\\s*\\(?request\\.(?:body|query)\\b').flatMap((match) => [...(match[1] ?? '').matchAll(new RegExp(`\\b${FIELD}\\b`, 'g'))].map(([name]) => `${file} request.${name}`)),
    ...all(`\\brequest\\.(?:body|query)[?!]?\\.(${FIELD})\\b`).map((match) => `${file} request.${match[1]}`),
  ];
}

/** Un objet de la charge, à ouvrir : ni liste, ni fonction, ni primitive. */
const isPlainObject = (checker: ts.TypeChecker, type: ts.Type): boolean =>
  (type.flags & ts.TypeFlags.Object) !== 0 && !checker.isArrayLikeType(type) && type.getCallSignatures().length === 0;

/** Les événements du client dont la charge — ou l'argument nu — porte un identifiant de message. Lu au TYPE. */
function socketDoors(): string[] {
  const program = ts.createProgram([EVENT_MAPS], { noEmit: true, skipLibCheck: true, strict: true, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext });
  const checker = program.getTypeChecker();
  const named = new RegExp(`^${FIELD}$`);
  const doors: string[] = [];
  program.getSourceFile(EVENT_MAPS)?.forEachChild((node) => {
    if (!ts.isInterfaceDeclaration(node) || node.name.text !== 'ClientToServerEvents') return;
    for (const member of node.members) {
      if (!ts.isPropertySignature(member) || !member.type || !ts.isFunctionTypeNode(member.type)) continue;
      const [payload] = member.type.parameters;
      if (!payload) continue;
      const event = member.name.getText().replace(/^\[CLIENT_EVENTS\.|\]$/g, '');
      if (named.test(payload.name.getText())) doors.push(`${event}(${payload.name.getText()})`);
      const visit = (type: ts.Type, trail: string): void => {
        for (const property of type.getProperties()) {
          const door = `${trail}.${property.name}`;
          if (named.test(property.name)) doors.push(door);
          const inner = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(property, payload));
          if (isPlainObject(checker, inner) && door.split('.').length < 5) visit(inner, door);
        }
      };
      visit(checker.getTypeAtLocation(payload), event);
    }
  });
  return doors;
}

const files = ['routes', 'validation'].flatMap((dir) => sources(path.join(SRC, dir))).map((file) => path.relative(SRC, file));
const foundRoutes = files.flatMap((file) => routeDoors(file, code(file)));
const foundFields = [...new Set(files.flatMap((file) => fieldDoors(file, code(file))))];
const foundSocket = socketDoors();

/** Employée ici : ni importée, ni définie. */
const uses = (text: string, name: string) =>
  new RegExp(`(?<!function |[\\w$.])${name}\\b(?!\\s*:)`).test(text.replace(/^import[\s\S]*?from .*$/gm, ''));

/** Le corps d'une fonction ou d'une méthode : de sa déclaration à la ligne qui ferme son indentation. */
function bodyOf(at: string): string {
  const [file, name] = at.split('#') as [string, string | undefined];
  const text = code(file);
  if (!name) return text;
  const start = new RegExp(`\\n([ \\t]*)(?:(?:export|private|public|protected|async|function|const)\\s+)+${name}\\b`).exec(text);
  if (!start) return '';
  const rest = text.slice(start.index + 1);
  const end = new RegExp(`\\n${start[1]}\\}[;,)]*[ \\t]*\\n`).exec(rest);
  return end ? rest.slice(0, end.index) : rest;
}

function holds(declaration: Declaration, segment?: string): string | null {
  if ('exempt' in declaration) return declaration.exempt.length > 20 ? null : 'exemption sans raison';
  const { law, at, via, from } = declaration;
  const caller = from ? bodyOf(from) : segment;
  if (via && caller !== undefined && !new RegExp(`\\b${via}\\b`).test(caller.replace(/^import[\s\S]*?from .*$/gm, ''))) return `${from ?? 'la porte'} n’appelle pas ${via}`;
  return uses(at ? bodyOf(at) : segment ?? '', law) ? null : `${law} n’est pas appelée dans ${at ?? 'le segment de la porte'}`;
}

describe('toute porte qui reçoit l’identifiant d’un message déclare sa garde (#26215)', () => {
  it('le relevé voit un corpus réel', () => {
    expect(files.length).toBeGreaterThan(200);
    expect(foundRoutes.length).toBeGreaterThan(20);
    expect(foundFields.length).toBeGreaterThan(20);
    expect(foundSocket.length).toBeGreaterThan(10);
  });

  it.each([
    ['routes', foundRoutes.map(({ key }) => key), ROUTES],
    ['schémas, corps et requêtes', foundFields, FIELDS],
    ['événements socket', foundSocket, SOCKET],
  ] as const)('%s : ni porte non déclarée, ni déclaration périmée', (_family, found, declared) => {
    expect([...found].sort()).toEqual(Object.keys(declared).sort());
  });

  it('chaque route pose la loi qu’elle déclare', () => {
    const missing = foundRoutes.map(({ key, segment }) => [key, ROUTES[key] ? holds(ROUTES[key], segment) : null]).filter(([, problem]) => problem);
    expect(missing).toEqual([]);
  });

  it('chaque champ et chaque événement mène à la loi qu’il déclare', () => {
    const missing = [FIELDS, SOCKET, UNNAMED].flatMap((declared) => Object.entries(declared)).map(([key, declaration]) => [key, holds(declaration)]).filter(([, problem]) => problem);
    expect(missing).toEqual([]);
  });
});
