import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { withEmailGate } from '@/lib/activation/email-gated-transport';

import { performAdminImageUpload } from './admin-user-images';
import { performCommunityImageUpload } from './community-settings';
import { performGroupPhotoUpdate } from './conversation-settings';
import { createHttpTransport, type ApiResult, type HttpRequest, type HttpTransport } from './http';
import { boundToIdentity, IDENTITY_CHANGED } from './identity-bound';
import { performImageUpdate, type ProfileActionDeps } from './profile-actions';
import { createAccountVault } from './accounts';
import { createSessionStore, type SessionStorage } from './session';

/**
 * **UNE IMAGE TÉLÉVERSÉE POUR UN COMPTE N'EST JAMAIS POSÉE PAR UN AUTRE** (#19492).
 *
 * Recompresser une image est un `await` sans réseau. Si l'appareil passe d'Ada
 * à Bob pendant ce temps, le téléversement puis la pose partaient sous le jeton
 * de Bob : s'il administre le même groupe ou la même communauté (ou la console),
 * l'image choisie par Ada était posée en son nom. Chaque opération est désormais
 * liée au compte qui l'a lancée : sous un autre compte, aucune requête ne part.
 */

type Call = { readonly method: string; readonly path: string };

const UPLOADED = { ok: true, data: { attachments: [{ fileUrl: '/api/v1/attachments/file/2026/12/u-ada/photo.jpg' }] } } as const;

const account = (initial: string) => {
  const state = { current: initial };
  return { identity: () => state.current, switchTo: (next: string) => (state.current = next) };
};

const scripted = (identity: () => string | null, answer: (req: HttpRequest) => unknown = () => UPLOADED) => {
  const calls: Call[] = [];
  const request = async <T,>(req: HttpRequest): Promise<ApiResult<T>> => {
    calls.push({ method: req.method, path: req.path });
    return answer(req) as ApiResult<T>;
  };
  const transport = Object.assign(async () => ({ ok: false, status: 0, error: 'jamais' }), { request, identity }) as unknown as HttpTransport;
  return { transport, calls };
};

const photo = () => new File([new Uint8Array([1, 2, 3])], 'photo.jpg', { type: 'image/jpeg' });

/** Une recompression pendant laquelle l'appareil change de compte. */
const switchingDuring = (who: ReturnType<typeof account>, next: string) => async (file: Blob) => {
  who.switchTo(next);
  return file;
};

const memoryStorage = (): SessionStorage => {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
};

const profileDeps = (transport: HttpTransport): ProfileActionDeps => {
  const session = createSessionStore({ storage: memoryStorage(), now: () => 0 });
  session.getState().establish({
    user: { id: 'u-ada', username: 'ada', displayName: 'Ada', systemLanguage: 'fr' },
    token: 'jeton-ada',
    sessionToken: 'session-ada',
    expiresIn: 3600,
  });
  return {
    source: 'gateway',
    transport,
    session,
    queryClient: new QueryClient(),
    accounts: createAccountVault({ storage: memoryStorage(), now: () => 0 }),
    isOnline: () => true,
  };
};

describe('boundToIdentity', () => {
  test('sous le compte qui l’a lancée, la requête part telle quelle', async () => {
    const who = account('ada');
    const { transport, calls } = scripted(who.identity, () => ({ ok: true, data: 'servi' }));
    const bound = boundToIdentity(transport);

    expect(await bound.request({ method: 'GET', path: '/x' })).toEqual({ ok: true, data: 'servi' });
    expect(calls).toEqual([{ method: 'GET', path: '/x' }]);
    expect(bound.held()).toBe(true);
  });

  test('sous un autre compte, rien ne part et le refus le nomme', async () => {
    const who = account('ada');
    const { transport, calls } = scripted(who.identity);
    const bound = boundToIdentity(transport);
    who.switchTo('bob');

    const result = await bound.request({ method: 'POST', path: '/x' });
    expect(result.ok === false && result.code).toBe(IDENTITY_CHANGED);
    expect(calls).toHaveLength(0);
    expect(bound.held()).toBe(false);
  });

  test('revenir au compte d’origine ne rouvre pas une opération qu’un autre compte a interrompue', async () => {
    const who = account('ada');
    const { transport, calls } = scripted(who.identity);
    const bound = boundToIdentity(transport);
    who.switchTo('bob');
    await bound.request({ method: 'POST', path: '/x' });
    who.switchTo('ada');

    const result = await bound.request({ method: 'POST', path: '/x' });
    expect(result.ok === false && result.code).toBe(IDENTITY_CHANGED);
    expect(calls).toHaveLength(0);
  });

  test('le transport de l’application expose son identité, même derrière la garde de l’e-mail', () => {
    const who = account('ada');
    const inner = createHttpTransport({ base: 'https://gate.test', identity: who.identity, fetchImpl: (async () => new Response('{}')) as unknown as typeof fetch });
    const gated = withEmailGate(inner, { ask: async () => false, emailUnproven: () => false });

    expect(gated.identity?.()).toBe('ada');
    who.switchTo('bob');
    expect(boundToIdentity(gated).held()).toBe(true);
    expect(gated.identity?.()).toBe('bob');
  });
});

describe('le compte change pendant la recompression : l’image d’Ada ne part jamais au nom de Bob', () => {
  test('sa propre photo de profil', async () => {
    const who = account('ada');
    const { transport, calls } = scripted(who.identity);

    const outcome = await performImageUpdate({
      kind: 'avatar',
      file: photo(),
      deps: { ...profileDeps(transport), recompress: switchingDuring(who, 'bob') },
    });

    expect(outcome).toEqual({ status: 'cancelled' });
    expect(calls).toHaveLength(0);
  });

  test('la photo de profil : un changement entre le téléversement et la pose ne pose rien', async () => {
    const who = account('ada');
    const { transport, calls } = scripted(who.identity, (req) => {
      if (req.path.endsWith('/attachments/upload')) who.switchTo('bob');
      return UPLOADED;
    });

    const outcome = await performImageUpdate({ kind: 'avatar', file: photo(), deps: { ...profileDeps(transport), recompress: async (file) => file } });

    expect(outcome).toEqual({ status: 'cancelled' });
    expect(calls.map((call) => call.method)).toEqual(['POST']);
  });

  test('l’image d’une communauté', async () => {
    const who = account('ada');
    const { transport, calls } = scripted(who.identity);

    const outcome = await performCommunityImageUpload({
      kind: 'banner',
      file: photo(),
      deps: { source: 'gateway', transport, isOnline: () => true, recompress: switchingDuring(who, 'bob') },
    });

    expect(outcome).toEqual({ status: 'cancelled' });
    expect(calls).toHaveLength(0);
  });

  test('l’image d’un membre posée par l’administration', async () => {
    const who = account('ada');
    const { transport, calls } = scripted(who.identity);

    const outcome = await performAdminImageUpload({
      userId: 'u-1',
      kind: 'avatar',
      file: photo(),
      deps: { source: 'gateway', transport, isOnline: () => true, recompress: switchingDuring(who, 'bob') },
    });

    expect(outcome).toEqual({ status: 'cancelled' });
    expect(calls).toHaveLength(0);
  });

  test('l’administration : un changement entre le téléversement et la pose ne pose rien', async () => {
    const who = account('ada');
    const { transport, calls } = scripted(who.identity, (req) => {
      if (req.path.endsWith('/attachments/upload')) who.switchTo('bob');
      return UPLOADED;
    });

    const outcome = await performAdminImageUpload({
      userId: 'u-1',
      kind: 'avatar',
      file: photo(),
      deps: { source: 'gateway', transport, isOnline: () => true, recompress: async (file) => file },
    });

    expect(outcome).toEqual({ status: 'cancelled' });
    expect(calls.map((call) => call.method)).toEqual(['POST']);
  });

  test('la photo d’un groupe', async () => {
    const who = account('ada');
    const { transport, calls } = scripted(who.identity);

    const outcome = await performGroupPhotoUpdate({
      conversationId: 'c-1',
      file: photo(),
      deps: { source: 'gateway', transport, queryClient: new QueryClient() },
      isOnline: () => true,
      recompress: switchingDuring(who, 'bob'),
    });

    expect(outcome).toEqual({ status: 'cancelled' });
    expect(calls).toHaveLength(0);
  });

  test('la photo d’un groupe : un changement entre le téléversement et la pose ne pose rien', async () => {
    const who = account('ada');
    const { transport, calls } = scripted(who.identity, (req) => {
      if (req.path.endsWith('/attachments/upload')) who.switchTo('bob');
      return UPLOADED;
    });

    const outcome = await performGroupPhotoUpdate({
      conversationId: 'c-1',
      file: photo(),
      deps: { source: 'gateway', transport, queryClient: new QueryClient() },
      isOnline: () => true,
      recompress: async (file) => file,
    });

    expect(outcome).toEqual({ status: 'cancelled' });
    expect(calls.map((call) => call.method)).toEqual(['POST']);
  });

  test('la photo d’un groupe, sans changement de compte, est téléversée puis posée', async () => {
    const who = account('ada');
    const { transport, calls } = scripted(who.identity, (req) => (req.method === 'PATCH' ? { ok: true, data: {} } : UPLOADED));

    const outcome = await performGroupPhotoUpdate({
      conversationId: 'c-1',
      file: photo(),
      deps: { source: 'gateway', transport, queryClient: new QueryClient() },
      isOnline: () => true,
      recompress: async (file) => file,
    });

    expect(outcome).toEqual({ status: 'applied', url: '/api/v1/attachments/file/2026/12/u-ada/photo.jpg', outcome: { ok: true } });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual(['POST /api/v1/attachments/upload', 'PATCH /api/v1/conversations/c-1']);
  });
});
