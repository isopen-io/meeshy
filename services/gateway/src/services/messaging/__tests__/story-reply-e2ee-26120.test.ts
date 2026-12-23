/**
 * #26120 — en bout en bout, aucun instantané lisible du post cité n'est servi,
 * y compris celui qu'une ligne d'avant la règle avait rangé.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { serveNewMessagePostReply, servePostReplyCitation, servePostReplyCitations } from '../servedPostReply';

const STORY = '507f1f77bcf86cd799439077';
const snapshot = { id: STORY, type: 'STORY', previewText: 'mon texte de story', authorName: 'Alice', createdAt: '2026-12-01T00:00:00.000Z' };
const row = (mode: string | null, over: Record<string, unknown> = {}) => ({
  id: 'm1', storyReplyToId: STORY, encryptionMode: mode, isEncrypted: mode === 'e2ee',
  postReplyTo: snapshot, metadata: { postReplyTo: snapshot }, ...over,
});

describe('réponse à une story dans une conversation chiffrée de bout en bout', () => {
  it.each(['e2ee', 'E2EE', 'regime-inconnu'])('mode %s : ni à la racine, ni dans metadata', (mode) => {
    const served = servePostReplyCitation(row(mode), new Map());
    expect(JSON.stringify(served)).not.toContain('mon texte de story');
    expect(served.storyReplyToId).toBe(STORY);
  });

  it('ni dans le message cité, et le reste de metadata demeure', () => {
    const served = servePostReplyCitation(
      { id: 'm2', encryptionMode: null, replyTo: row('e2ee', { metadata: { postReplyTo: snapshot, trackingLinks: [] } }) }, new Map(),
    );
    expect(JSON.stringify(served)).not.toContain('mon texte de story');
    expect(served.replyTo.metadata).toEqual({ trackingLinks: [] });
  });

  it.each(['replyTo', 'forwardedFrom'])('une ligne chiffrée dont %s répond en clair à une story RETIRÉE ne la sert plus', (key) => {
    const withdrawn = new Map([[STORY, { at: new Date('2026-12-02T00:00:00.000Z'), post: { id: STORY, type: 'STORY' } }]]) as never;
    const served = servePostReplyCitation({ id: 'm2', isEncrypted: true, encryptionMode: 'e2ee', [key]: row(null) }, withdrawn);
    expect(JSON.stringify(served)).not.toContain('mon texte de story');
    expect(served).toMatchObject({ [key]: { postReplyTo: { id: STORY, previewText: '', deletedAt: '2026-12-02T00:00:00.000Z' } } });
  });

  it.each([null, 'server', 'hybrid'])('mode %s : la citation reste servie', (mode) => {
    expect(servePostReplyCitation(row(mode), new Map()).postReplyTo).toEqual(snapshot);
  });

  it('les lectures par lot suivent la même loi', async () => {
    const prisma = { post: { findMany: jest.fn<any>().mockResolvedValue([]), findUnique: jest.fn<any>() } };
    const served = await servePostReplyCitations(prisma as never, [row('e2ee')]);
    expect(JSON.stringify(served)).not.toContain('mon texte de story');
  });

  it('`message:new` ne relit pas la story pour la servir', async () => {
    const findUnique = jest.fn<any>();
    const served = await serveNewMessagePostReply({ post: { findUnique, findMany: jest.fn<any>() } } as never, { storyReplyToId: STORY, encryptionMode: 'e2ee', isEncrypted: true });
    expect(served).toEqual({});
    expect(findUnique).not.toHaveBeenCalled();
  });
});
