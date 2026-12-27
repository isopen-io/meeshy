import { describe, expect, test } from 'bun:test';

import { conversationAttachmentsQueryOptions } from './conversation-attachments';
import type { ApiResult, HttpRequest } from './http';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'a1', mimeType: 'application/pdf', fileUrl: '2026/12/u/facture.pdf', thumbnailUrl: null, fileSize: 42, originalName: 'facture.pdf', createdAt: '2026-12-02T10:00:00.000Z',
  senderName: 'Nour', conversationTitle: 'Vacances', conversationId: 'c1', ...over,
});

const answering = (answer: ApiResult<unknown>) => {
  const sent: string[] = [];
  return { sent, transport: { request: async <T>({ path }: HttpRequest) => (sent.push(path), answer as ApiResult<T>) } };
};

describe('les médias de mes conversations (#23089)', () => {
  test('la famille et le nom partent à la passerelle, et la suite suit son curseur', async () => {
    const { sent, transport } = answering({ ok: true, data: { attachments: [row()] }, pagination: { nextCursor: 'a1' } as never });
    const options = conversationAttachmentsQueryOptions({ transport }, { family: 'document', term: 'fac' });
    const page = await options.queryFn({ pageParam: null });
    await options.queryFn({ pageParam: options.getNextPageParam(page) ?? null });
    expect(sent).toEqual(['/api/v1/attachments/search?limit=30&family=document&q=fac', '/api/v1/attachments/search?limit=30&family=document&q=fac&cursor=a1']);
    expect(options.enabled).toBe(true);
  });

  test('un fichier se lit par son identifiant, jamais par l’adresse nue de sa clé', async () => {
    const { transport } = answering({ ok: true, data: { attachments: [row()] } });
    const { items } = await conversationAttachmentsQueryOptions({ transport }, { family: 'document', term: '' }).queryFn({ pageParam: null });
    expect(items).toEqual([{ id: 'a1', mimeType: 'application/pdf', fileUrl: '/api/v1/attachments/a1', thumbnailUrl: null, fileSize: 42, originalName: 'facture.pdf', postedAt: Date.parse('2026-12-02T10:00:00.000Z'), senderName: 'Nour', conversationTitle: 'Vacances' }]);
  });

  test('une passerelle qui ignore la famille ne mélange pas les puces ; une ligne illisible s’écarte', async () => {
    const { transport } = answering({ ok: true, data: { attachments: [row(), row({ id: 'a2', mimeType: 'audio/mpeg' }), { id: 'cassée' }, null] } });
    const { items } = await conversationAttachmentsQueryOptions({ transport }, { family: 'audio', term: '' }).queryFn({ pageParam: null });
    expect(items.map(({ id }) => id)).toEqual(['a2']);
  });

  test('sans famille ni nom, rien ne se demande ; un refus est une erreur', async () => {
    const { transport } = answering({ ok: false, status: 500, error: 'x' } as never);
    const options = conversationAttachmentsQueryOptions({ transport }, { family: null, term: '' });
    expect(options.enabled).toBe(false);
    expect(await options.queryFn({ pageParam: null }).then(() => 'lue', () => 'refusée')).toBe('refusée');
  });
});
