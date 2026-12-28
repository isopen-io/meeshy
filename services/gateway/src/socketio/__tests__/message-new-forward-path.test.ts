/**
 * @jest-environment node
 *
 * Un transfert réutilise le fichier d'origine, dont le chemin porte l'identifiant de son auteur. L'envoi REST suit la
 * règle du socket : l'adresse ne se tait que pour qui a coupé « Afficher la source des transferts », d'un côté ou de l'autre.
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import { getIoState } from './helpers/message-new-parity-mocks';
import { MeeshySocketIOManager } from '../MeeshySocketIOManager';
import { makeTranslationService, makePrisma, makeContractMessage, makeAttachmentRow, seedParticipantsAlways, CONVERSATION_ID } from './helpers/message-new-parity-fixtures';
import * as privacyCache from '../../services/preferences/privacy-cache';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

const ORIGINAL_AUTHOR = '507f1f77bcf86cd7994390aa';
const pathOf = (name: string) => `/api/v1/attachments/file/2026%2F12%2F${ORIGINAL_AUTHOR}%2F${name}`;
const FORWARDED = {
  isForwarded: true,
  forwardedFromAttachmentId: 'att-origine',
  fileUrl: pathOf('photo.jpg'),
  thumbnailUrl: pathOf('photo-thumb.jpg'),
  imageVariants: [{ width: 400, height: 300, size: 9, format: 'webp', url: pathOf('photo-400.webp') }],
  avifVariants: [{ width: 400, height: 300, size: 9, format: 'avif', url: pathOf('photo-400.avif') }],
  renditions: [{ codec: 'heic', width: 400, height: 300, size: 9, url: pathOf('photo.heic') }],
};

type Served = { attachments: Array<{ fileUrl: string }> };

const peerPayloads = async (attachment: Record<string, unknown>, hiding: readonly string[]) => {
  const io = getIoState();
  const prisma = makePrisma();
  seedParticipantsAlways(prisma);
  // Le harnais partagé saute la lecture groupée des préférences : la voici, pour les seuls comptes qui ont refusé.
  jest.spyOn(privacyCache, 'loadPrivacyPreferencesCached').mockImplementation(async (_prisma, ids) =>
    new Map(ids.filter((id) => hiding.includes(id)).map((id) => [id, { showForwardSource: false }])));
  const manager = new MeeshySocketIOManager({} as never, prisma as never, makeTranslationService() as never);
  await manager.initialize();
  io.toEmit.mockClear();
  await manager.broadcastMessage(makeContractMessage({ attachments: [makeAttachmentRow(attachment)] }) as never, CONVERSATION_ID);
  return (io.toEmit as jest.Mock).mock.calls.filter(([event]) => event === SERVER_EVENTS.MESSAGE_NEW).map(([, payload]) => payload as Served);
};

/** Les émissions partent dans l'ordre : la conversation, l'expéditeur, puis chaque lecteur servi à part. */
const namesTheAuthor = (payload: Served) => JSON.stringify(payload).includes(ORIGINAL_AUTHOR);

afterEach(() => jest.restoreAllMocks());

describe('message:new — un transfert envoyé par REST', () => {
  it('sert l’adresse ordinaire quand personne n’a coupé la source', async () => {
    const payloads = await peerPayloads(FORWARDED, []);

    expect(payloads.length).toBeGreaterThan(0);
    payloads.forEach((payload) => expect(payload.attachments[0]?.fileUrl).toBe(FORWARDED.fileUrl));
  });

  it('ne le dit qu’à lui quand l’EXPÉDITEUR a coupé la source', async () => {
    const payloads = await peerPayloads(FORWARDED, ['sender-userId']);

    expect(payloads.map(namesTheAuthor)).toEqual([false, true]);
    expect(payloads[0]?.attachments[0]?.fileUrl).toBe('/api/v1/attachments/att-123456789012');
  });

  it('sert au LECTEUR qui a coupé la source une charge à lui, sans le chemin', async () => {
    const payloads = await peerPayloads(FORWARDED, ['peer-userId']);

    expect(payloads.map(namesTheAuthor)).toEqual([true, true, false]);
  });

  it('une pièce qui n’est pas un transfert garde son adresse', async () => {
    const [payload] = await peerPayloads({}, []);

    expect(payload?.attachments[0]?.fileUrl).toBe('https://cdn.meeshy.me/uploads/photo-generee.jpg');
  });
});
