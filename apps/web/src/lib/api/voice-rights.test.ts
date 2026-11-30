import { describe, expect, test } from 'bun:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';

import { CONSENT_POLICY_VERSION_DEFAULT } from '@meeshy/shared/types/consents';

import { CONSENTS_QUERY_KEY, type GrantedConsents } from './consents';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { effectiveVoiceRights, missingVoiceRight, performVoiceRightEdit, VOICE_RIGHTS } from './voice-rights';

/**
 * LES DROITS DE SA VOIX (#16419) — transcrire, traduire en audio, cloner :
 * trois consentements de la chaîne vocale (`voice-data` → `voice-profile` →
 * `voice-cloning`), lus par `GET /me/consents` et écrits par `PUT
 * /me/consents/{purpose}`, les routes que la passerelle sert déjà.
 */

function scripted(responses: ReadonlyArray<ApiResult<unknown>>) {
  const calls: HttpRequest[] = [];
  const queue = [...responses];
  const request = async (req: HttpRequest) => {
    calls.push(req);
    const next = queue.shift();
    if (next === undefined) throw new Error('aucune réponse prévue');
    return next;
  };
  const transport = Object.assign(((req: HttpRequest) => request(req)) as unknown as HttpTransport, { request });
  return { transport, calls };
}

const seeded = (granted: GrantedConsents): QueryClient => {
  const client = new QueryClient();
  client.setQueryData<GrantedConsents>(CONSENTS_QUERY_KEY, granted);
  return client;
};

const cached = (client: QueryClient) => [...(client.getQueryData<GrantedConsents>(CONSENTS_QUERY_KEY) ?? [])].sort();

describe('les trois droits, dans l’ordre de la chaîne vocale', () => {
  test('transcrire, traduire en audio, cloner — chacun porté par son consentement', () => {
    expect(VOICE_RIGHTS.map(({ key, purpose }) => [key, purpose])).toEqual([
      ['voice-transcription', 'voice-data'],
      ['voice-translation', 'voice-profile'],
      ['voice-cloning', 'voice-cloning'],
    ]);
  });

  test('un droit n’est ouvert que si son consentement ET ceux dont il dépend sont accordés', () => {
    expect(effectiveVoiceRights(['data-processing', 'voice-data', 'voice-cloning'])).toEqual({
      'voice-transcription': true,
      'voice-translation': false,
      'voice-cloning': false,
    });
    expect(effectiveVoiceRights(['voice-data'])).toEqual({ 'voice-transcription': false, 'voice-translation': false, 'voice-cloning': false });
  });
});

describe('missingVoiceRight — ce que la note d’un vocal ouvre', () => {
  test('aucun consentement : la transcription d’abord', () => {
    expect(missingVoiceRight([])).toBe('voice-transcription');
  });

  test('transcription accordée : la traduction audio', () => {
    expect(missingVoiceRight(['data-processing', 'voice-data'])).toBe('voice-translation');
  });

  test('transcription et traduction accordées : rien ne manque (le clonage reste un choix)', () => {
    expect(missingVoiceRight(['data-processing', 'voice-data', 'voice-profile'])).toBeNull();
  });

  test('consentements inconnus (pas encore lus, ou illisibles) : aucune note, jamais un manque deviné', () => {
    expect(missingVoiceRight(undefined)).toBeNull();
  });
});

describe('performVoiceRightEdit — optimiste, retour arrière sur refus', () => {
  test('accorder ouvre le droit ET ceux dont il dépend avant la réponse, par PUT /me/consents/{purpose}', async () => {
    const client = seeded(['analytics']);
    let release: (value: ApiResult<unknown>) => void = () => undefined;
    const calls: HttpRequest[] = [];
    const request = (req: HttpRequest) => {
      calls.push(req);
      return new Promise<ApiResult<unknown>>((resolve) => (release = resolve));
    };
    const transport = Object.assign(request as unknown as HttpTransport, { request });
    const pending = performVoiceRightEdit({ right: 'voice-translation', granted: true, deps: { transport, queryClient: client, isOnline: () => true } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(cached(client)).toEqual(['analytics', 'data-processing', 'voice-data', 'voice-profile']);
    expect(calls).toEqual([
      { method: 'PUT', path: '/api/v1/me/consents/voice-profile', body: { granted: true, policyVersion: CONSENT_POLICY_VERSION_DEFAULT } },
    ]);
    release({ ok: true, data: { purpose: 'voice-profile', granted: true } });
    expect(await pending).toEqual({ status: 'saved' });
    expect(cached(client)).toEqual(['analytics', 'data-processing', 'voice-data', 'voice-profile']);
  });

  test('retirer ne ferme que ce consentement, jamais ceux dont il dépend', async () => {
    const client = seeded(['data-processing', 'voice-data', 'voice-profile']);
    const { transport } = scripted([{ ok: true, data: { purpose: 'voice-data', granted: false } }]);
    expect(await performVoiceRightEdit({ right: 'voice-transcription', granted: false, deps: { transport, queryClient: client, isOnline: () => true } })).toEqual({
      status: 'saved',
    });
    expect(cached(client)).toEqual(['data-processing', 'voice-profile']);
    expect(effectiveVoiceRights(cached(client))['voice-translation']).toBe(false);
  });

  test('un refus rend exactement l’état d’avant', async () => {
    const client = seeded(['analytics']);
    const { transport } = scripted([{ ok: false, status: 500, error: 'boom' }]);
    expect(await performVoiceRightEdit({ right: 'voice-cloning', granted: true, deps: { transport, queryClient: client, isOnline: () => true } })).toEqual({
      status: 'refused',
    });
    expect(cached(client)).toEqual(['analytics']);
  });

  test('le clonage refusé faute de 18 ans révolus le dit', async () => {
    const client = seeded([]);
    const { transport } = scripted([{ ok: false, status: 403, error: 'VOICE_CLONING_AGE_REQUIRED', code: 'VOICE_CLONING_AGE_REQUIRED' }]);
    expect(await performVoiceRightEdit({ right: 'voice-cloning', granted: true, deps: { transport, queryClient: client, isOnline: () => true } })).toEqual({
      status: 'age-required',
    });
    expect(cached(client)).toEqual([]);
  });

  test('une réponse qui dit « non accordé » l’emporte sur l’optimisme', async () => {
    const client = seeded([]);
    const { transport } = scripted([{ ok: true, data: { purpose: 'voice-data', granted: false } }]);
    expect(await performVoiceRightEdit({ right: 'voice-transcription', granted: true, deps: { transport, queryClient: client, isOnline: () => true } })).toEqual({
      status: 'refused',
    });
    expect(cached(client)).toEqual([]);
  });

  test('deux bascules en vol : le refus de la première ne laisse pas l’écran contredire la passerelle', async () => {
    const client = seeded([]);
    const server: GrantedConsents = ['data-processing', 'voice-data', 'voice-profile'];
    const observer = new QueryObserver(client, { queryKey: CONSENTS_QUERY_KEY, queryFn: async () => server, staleTime: Number.POSITIVE_INFINITY });
    const stop = observer.subscribe(() => undefined);
    const releases: Array<(value: ApiResult<unknown>) => void> = [];
    const request = (_req: HttpRequest) => new Promise<ApiResult<unknown>>((resolve) => releases.push(resolve));
    const transport = Object.assign(request as unknown as HttpTransport, { request });
    const deps = { transport, queryClient: client, isOnline: () => true };
    const first = performVoiceRightEdit({ right: 'voice-transcription', granted: true, deps });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = performVoiceRightEdit({ right: 'voice-translation', granted: true, deps });
    await new Promise((resolve) => setTimeout(resolve, 0));
    releases[0]?.({ ok: false, status: 500, error: 'boom' });
    expect(await first).toEqual({ status: 'refused' });
    releases[1]?.({ ok: true, data: { purpose: 'voice-profile', granted: true } });
    expect(await second).toEqual({ status: 'saved' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    stop();
    expect(cached(client)).toEqual([...server].sort());
  });

  test('hors ligne, rien ne part et rien ne change', async () => {
    const client = seeded([]);
    const { transport, calls } = scripted([]);
    expect(await performVoiceRightEdit({ right: 'voice-transcription', granted: true, deps: { transport, queryClient: client, isOnline: () => false } })).toEqual({
      status: 'offline',
    });
    expect(calls).toEqual([]);
    expect(cached(client)).toEqual([]);
  });
});
