/**
 * @jest-environment node
 *
 * #26334 — la pièce d'un message mort ne se traduit plus et ne prête plus sa
 * voix, même à qui l'a déposée : ses octets ne se servent plus non plus.
 *
 * Les deux services passent par leurs méthodes PUBLIQUES, et le double ne rend
 * que les colonnes demandées : une échéance oubliée dans un `select` se lirait
 * « pas d'échéance », et la porte s'ouvrirait en silence.
 */
import { EventEmitter } from 'node:events';
import { AttachmentTranslateService } from '../../AttachmentTranslateService';
import { VoiceProfileService } from '../../VoiceProfileService';

const MOI = '507f1f77bcf86cd799439011';
const PAST = new Date(Date.now() - 1_000);
const AHEAD = new Date(Date.now() + 60_000);

type Row = Readonly<Record<string, unknown>>;
type Projection = Readonly<Record<string, boolean | { readonly select: Projection }>>;

const projected = (row: Row, select: Projection): Row =>
  Object.fromEntries(Object.entries(select).map(([column, asked]) =>
    [column, typeof asked === 'object' ? projected(row[column] as Row, asked.select) : row[column]]));

const carrier = (over: Row = {}): Row => ({
  id: 'm1', conversationId: 'c1', senderId: 'p-moi', deletedAt: null, expiresAt: null, viewOnceBurnAt: null, viewOnceBurnedAt: null, lifetimeEndsAt: null, ...over,
});

const world = (message: Row) => {
  const row: Row = { id: 'a1', messageId: 'm1', mimeType: 'chemistry/unknown', uploadedBy: MOI, filePath: 'x', message };
  return {
    messageAttachment: {
      findUnique: async ({ select, include }: { select?: Projection; include?: Projection }) =>
        (select ? projected(row, select) : { ...row, mimeType: 'audio/unknown', ...projected(row, include ?? {}) }),
    },
    participant: { findFirst: async () => ({ id: 'p-moi' }) },
    user: { findUnique: async () => ({ id: MOI, voiceProfileConsentAt: new Date(), voiceModel: null }) },
  };
};

const translated = (message: Row) =>
  new AttachmentTranslateService(world(message) as never, new EventEmitter() as never).translate(MOI, 'a1', { targetLanguages: ['fr'] });
const cloned = (message: Row) =>
  new VoiceProfileService(world(message) as never, new EventEmitter() as never).registerProfile(MOI, { attachmentId: 'a1' } as never);

const DEAD: ReadonlyArray<readonly [string, Row]> = [
  ['arrivé à la fin de sa durée de vie', { lifetimeEndsAt: PAST }],
  ['supprimé', { deletedAt: PAST }],
  ['éphémère échu', { expiresAt: PAST }],
  ['à vue unique, brûlé', { viewOnceBurnedAt: PAST }],
];

describe('la pièce d’un message mort', () => {
  it.each(DEAD)('%s : ne se traduit plus', async (_title, over) => {
    expect(await translated(carrier(over))).toMatchObject({ success: false, errorCode: 'ACCESS_DENIED' });
  });

  it.each(DEAD)('%s : ne prête plus sa voix', async (_title, over) => {
    const { success, error } = await cloned(carrier(over));
    expect({ success, error }).toEqual({ success: false, error: 'Access denied to this attachment' });
  });

  it('tant qu’il vit, les deux services passent la porte', async () => {
    expect(await translated(carrier({ lifetimeEndsAt: AHEAD }))).toMatchObject({ errorCode: 'UNSUPPORTED_TYPE' });
    expect((await cloned(carrier({ lifetimeEndsAt: AHEAD }))).error).not.toContain('Access denied');
  });
});
