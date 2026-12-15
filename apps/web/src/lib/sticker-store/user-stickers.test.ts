import { describe, expect, test } from 'bun:test';

import type { HttpRequest } from '@/lib/api/http';

import { createUserStickerGrants, type UserStickerRequest } from './user-stickers';

const ID = 'a'.repeat(32);

const granted = (url: string, expiresAt: string) => ({ ok: true as const, data: { id: ID, url, expiresAt, mimeType: 'image/webp', width: 512, height: 512, animated: false } });

const recording = (answer: () => unknown) => {
  const calls: HttpRequest[] = [];
  const request: UserStickerRequest = async (call) => {
    calls.push(call);
    return answer() as never;
  };
  return { calls, request };
};

describe('l’adresse signée d’un sticker de bibliothèque (#23218)', () => {
  test('demandée à GET /stickers/:id, puis gardée jusqu’à son échéance', async () => {
    let clock = Date.parse('2026-12-15T10:00:00.000Z');
    const { calls, request } = recording(() => granted('/api/v1/stickers/file/t1', '2026-12-15T10:05:00.000Z'));
    const grants = createUserStickerGrants({ request, now: () => clock });
    expect(grants.peek(ID)).toBeUndefined();
    expect(await grants.load(ID)).toEqual({ url: '/api/v1/stickers/file/t1', width: 512, height: 512 });
    expect(calls).toEqual([{ method: 'GET', path: `/api/v1/stickers/${ID}` }]);
    expect(grants.peek(ID)?.url).toBe('/api/v1/stickers/file/t1');
    await grants.load(ID);
    expect(calls).toHaveLength(1);
    clock = Date.parse('2026-12-15T10:04:50.000Z');
    expect(grants.peek(ID)).toBeUndefined();
  });

  test('un refus (404 d’un lecteur non autorisé) rend null, et le repli se sert', async () => {
    const { request } = recording(() => ({ ok: false, status: 404, error: 'Sticker not found' }));
    const grants = createUserStickerGrants({ request });
    expect(await grants.load(ID)).toBeNull();
  });

  test('une réponse qui ne porte pas d’adresse rend null', async () => {
    const { request } = recording(() => ({ ok: true, data: { id: ID } }));
    expect(await createUserStickerGrants({ request }).load(ID)).toBeNull();
  });

  test('deux lectures simultanées font UNE demande', async () => {
    const { calls, request } = recording(() => granted('/f', '2999-01-01T00:00:00.000Z'));
    const grants = createUserStickerGrants({ request });
    await Promise.all([grants.load(ID), grants.load(ID)]);
    expect(calls).toHaveLength(1);
  });

  test('vider (fin de session) oublie toutes les adresses : elles sont liées au lecteur', async () => {
    const { calls, request } = recording(() => granted('/f', '2999-01-01T00:00:00.000Z'));
    const grants = createUserStickerGrants({ request });
    await grants.load(ID);
    grants.clear();
    expect(grants.peek(ID)).toBeUndefined();
    await grants.load(ID);
    expect(calls).toHaveLength(2);
  });
});
