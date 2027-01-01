import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { FRIENDS_QUERY_PREFIX } from './friends-keys';
import {
  RELATION_LINKS_QUERY_KEY,
  decodeRelationLink,
  decodeRitualStep,
  loadRelationLinks,
  loadRelationRaiseGate,
  lowerRelation,
  relationRaiseGateQueryKey,
  relationLinksQueryOptions,
  relationRefusalOf,
  runRitualPhase,
} from './relations';

/**
 * MES CERCLES, CÔTÉ PORT (#13938) — `GET /api/v1/relations` et le rituel du Sang
 * (`POST /api/v1/relations/:userId/ritual`). Miroir de `RelationLink`,
 * `RelationRitualStep` et `RelationRefusal` (MeeshySDK `Relations/`) : un
 * décodage tolérant et FERMÉ par défaut — un niveau inconnu se lit Public,
 * jamais un niveau plus haut.
 */

function fakeTransport(result: ApiResult<unknown>) {
  const requests: HttpRequest[] = [];
  const transport = (async () => result) as unknown as HttpTransport;
  transport.request = (async (req: HttpRequest) => {
    requests.push(req);
    return result;
  }) as HttpTransport['request'];
  return { transport, requests };
}

const servedLink = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  userId: '64b000000000000000000001',
  effectiveLevel: 'FRIEND',
  grantedByMe: 'CLOSE',
  since: '2026-10-01T00:00:00.000Z',
  progress: { activeWeeks: 3, needed: 4, missing: [] },
  eligibleFor: null,
  ...overrides,
});

describe('decodeRelationLink', () => {
  test('lit un lien servi tel quel', () => {
    expect(decodeRelationLink(servedLink())).toEqual({
      userId: '64b000000000000000000001',
      effectiveLevel: 'FRIEND',
      grantedByMe: 'CLOSE',
      since: '2026-10-01T00:00:00.000Z',
      progress: { activeWeeks: 3, needed: 4, missing: [] },
      eligibleFor: null,
    });
  });

  test('un niveau inconnu ou réservé se lit Public — jamais un niveau plus haut', () => {
    const link = decodeRelationLink(servedLink({ effectiveLevel: 'ATOM', grantedByMe: 'close' }));
    expect(link?.effectiveLevel).toBe('PUBLIC');
    expect(link?.grantedByMe).toBe('PUBLIC');
  });

  test('une éligibilité illisible se lit null ; seules Proche et Sang sont des éligibilités', () => {
    expect(decodeRelationLink(servedLink({ eligibleFor: 'CLOSE' }))?.eligibleFor).toBe('CLOSE');
    expect(decodeRelationLink(servedLink({ eligibleFor: 'BLOOD' }))?.eligibleFor).toBe('BLOOD');
    expect(decodeRelationLink(servedLink({ eligibleFor: 'FRIEND' }))?.eligibleFor).toBeNull();
    expect(decodeRelationLink(servedLink({ eligibleFor: 42 }))?.eligibleFor).toBeNull();
  });

  test('une progression incomplète ne fait pas tomber le lien : zéro, absent, vide', () => {
    expect(decodeRelationLink(servedLink({ progress: undefined }))?.progress).toEqual({ activeWeeks: 0, needed: null, missing: [] });
    expect(decodeRelationLink(servedLink({ progress: { activeWeeks: 'x', needed: -1, missing: ['audio', 3, 'message'] } }))?.progress).toEqual({
      activeWeeks: 0,
      needed: null,
      missing: ['audio', 'message'],
    });
  });

  test('sans identifiant de personne, la ligne est illisible', () => {
    expect(decodeRelationLink(servedLink({ userId: '' }))).toBeNull();
    expect(decodeRelationLink(null)).toBeNull();
    expect(decodeRelationLink('FRIEND')).toBeNull();
  });

  test('aucun champ de plus ne passe : ni nom, ni présence, ni cool-down', () => {
    const link = decodeRelationLink(servedLink({ displayName: 'Ada', isOnline: true, lastActiveAt: '2026-11-01', cooldownUntil: '2026-12-01' }));
    expect(Object.keys(link ?? {}).sort()).toEqual(['effectiveLevel', 'eligibleFor', 'grantedByMe', 'progress', 'since', 'userId']);
  });
});

describe('loadRelationLinks — GET /api/v1/relations', () => {
  test('lit la route générée et écarte les lignes illisibles', async () => {
    const { transport, requests } = fakeTransport({ ok: true, data: [servedLink(), { userId: '' }, servedLink({ userId: '64b000000000000000000002', effectiveLevel: 'BLOOD' })] });
    const result = await loadRelationLinks({ source: 'gateway', transport });
    expect(requests.map((r) => [r.method, r.path])).toEqual([['GET', '/api/v1/relations']]);
    expect(result.ok && result.data.map((l) => [l.userId, l.effectiveLevel])).toEqual([
      ['64b000000000000000000001', 'FRIEND'],
      ['64b000000000000000000002', 'BLOOD'],
    ]);
  });

  test('un échec passe tel quel', async () => {
    const failure: ApiResult<unknown> = { ok: false, status: 503, error: 'panne' };
    const { transport } = fakeTransport(failure);
    expect(await loadRelationLinks({ source: 'gateway', transport })).toEqual(failure);
  });

  test('la clé vit dans la famille `friends` : une demande acceptée, refusée ou annulée relit aussi les cercles', () => {
    expect(RELATION_LINKS_QUERY_KEY.slice(0, FRIENDS_QUERY_PREFIX.length)).toEqual([...FRIENDS_QUERY_PREFIX]);
    const { transport } = fakeTransport({ ok: true, data: [] });
    expect(relationLinksQueryOptions({ source: 'gateway', transport }).queryKey).toEqual(RELATION_LINKS_QUERY_KEY);
  });
});

describe('l’identité des personnes jointe aux liens (#26653) — GET /api/v1/relations?expand=identity', () => {
  const ring = { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null };
  const identity = { username: 'ada', displayName: 'Ada Lovelace', avatar: 'https://cdn.example/ada.png', avatarRing: ring };
  const readWith = async (served: Readonly<Record<string, unknown>>) => {
    const { transport, requests } = fakeTransport({ ok: true, data: [servedLink(served)] });
    const result = await loadRelationLinks({ source: 'gateway', transport, identity: true });
    return { person: result.ok ? result.data[0]?.identity : 'échec', paths: requests.map((request) => request.path) };
  };

  test('demandée, elle nomme la personne du lien, contour compris', async () => {
    const { person, paths } = await readWith({ identity });
    expect(paths).toEqual(['/api/v1/relations?expand=identity']);
    expect(person).toEqual({ id: '64b000000000000000000001', username: 'ada', displayName: 'Ada Lovelace', avatar: 'https://cdn.example/ada.png', ring });
  });

  test('sans nom affiché, sans photo ni contour : le nom d’utilisateur suffit', async () => {
    expect((await readWith({ identity: { username: 'ada', displayName: ' ', avatar: null, avatarRing: null } })).person).toEqual({
      id: '64b000000000000000000001',
      username: 'ada',
      displayName: null,
      avatar: null,
    });
  });

  test('demandée et pas servie, ou illisible : `null` — l’écran lit alors la fiche', async () => {
    expect((await readWith({})).person).toBeNull();
    expect((await readWith({ identity: { username: ' ' } })).person).toBeNull();
    expect((await readWith({ identity: 'ada' })).person).toBeNull();
  });

  test('non demandée, elle n’est ni dans l’adresse ni dans le lien', async () => {
    const { transport, requests } = fakeTransport({ ok: true, data: [servedLink()] });
    const result = await loadRelationLinks({ source: 'gateway', transport });
    expect(requests.map((request) => request.path)).toEqual(['/api/v1/relations']);
    expect(result.ok && Object.keys(result.data[0] ?? {})).not.toContain('identity');
  });

  test('une seule entrée : la relecture d’une autre surface garde les noms à jour au lieu de les effacer', async () => {
    const client = new QueryClient();
    const { transport, requests } = fakeTransport({ ok: true, data: [servedLink({ identity })] });
    const deps = { source: 'gateway' as const, transport };
    await client.fetchQuery({ ...relationLinksQueryOptions(deps), staleTime: 0 });
    await client.fetchQuery({ ...relationLinksQueryOptions(deps, { identity: true }), staleTime: 0 });
    await client.fetchQuery({ ...relationLinksQueryOptions(deps), staleTime: 0 });
    expect(requests.map((request) => request.path)).toEqual(['/api/v1/relations', '/api/v1/relations?expand=identity', '/api/v1/relations?expand=identity']);
    expect(client.getQueryCache().getAll()).toHaveLength(1);
    expect(client.getQueryData<readonly { readonly identity?: { readonly username: string } | null }[]>(RELATION_LINKS_QUERY_KEY)?.[0]?.identity?.username).toBe('ada');
  });
});

describe('runRitualPhase — POST /api/v1/relations/:userId/ritual', () => {
  test('start part sans jeton ni consentement', async () => {
    const { transport, requests } = fakeTransport({ ok: true, data: { token: 't1', requestId: 'r1', expiresAt: '2026-11-02T10:00:00Z', holdWindowMs: 15000 } });
    const result = await runRitualPhase({ source: 'gateway', transport }, { userId: 'u 1', phase: 'start' });
    expect(requests.map((r) => [r.method, r.path, r.body])).toEqual([['POST', '/api/v1/relations/u%201/ritual', { phase: 'start' }]]);
    expect(result).toEqual({ ok: true, data: { token: 't1', holdWindowMs: 15000, held: null, completed: null } });
  });

  test('confirm porte le jeton et les QUATRE consentements explicites', async () => {
    const { transport, requests } = fakeTransport({ ok: true, data: { completed: true, level: 'BLOOD' } });
    const consents = { listeningTitle: true, locationLive: false, locationHistory: false, locationProximity: true };
    const result = await runRitualPhase({ source: 'gateway', transport }, { userId: 'u1', phase: 'confirm', token: 't1', consents });
    expect(requests[0]?.body).toEqual({ phase: 'confirm', token: 't1', consents });
    expect(result.ok && result.data.completed).toBe(true);
  });

  test('un refus typé se lit sur le code machine, jamais sur la phrase', () => {
    expect(relationRefusalOf({ ok: false, status: 409, error: 'L’autre a lâché', code: 'RELATION_RITUAL_LAPSED' })).toBe('RELATION_RITUAL_LAPSED');
    expect(relationRefusalOf({ ok: false, status: 400, error: 'x', code: 'RELATION_CONSENT_REQUIRED' })).toBe('RELATION_CONSENT_REQUIRED');
    expect(relationRefusalOf({ ok: false, status: 409, error: 'x', code: 'RELATION_COOLDOWN' })).toBe('RELATION_COOLDOWN');
    expect(relationRefusalOf({ ok: false, status: 500, error: 'RELATION_RITUAL_LAPSED' })).toBeNull();
    expect(relationRefusalOf({ ok: false, status: 409, error: 'x', code: 'AUTRE' })).toBeNull();
  });

  test('une étape illisible ne fabrique rien', () => {
    expect(decodeRitualStep({ token: 3, holdWindowMs: 'x', held: 'yes' })).toEqual({ token: null, holdWindowMs: null, held: null, completed: null });
    expect(decodeRitualStep(null)).toEqual({ token: null, holdWindowMs: null, held: null, completed: null });
  });
});

describe('lowerRelation — POST /api/v1/relations/:userId/level (#14910)', () => {
  test('envoie le niveau visé et lit la vue du lien servie', async () => {
    const { transport, requests } = fakeTransport({ ok: true, data: servedLink({ effectiveLevel: 'ACQUAINTANCE', grantedByMe: 'ACQUAINTANCE' }) });
    const result = await lowerRelation({ source: 'gateway', transport }, { userId: 'u 1', level: 'ACQUAINTANCE' });
    expect(requests.map((r) => [r.method, r.path, r.body])).toEqual([['POST', '/api/v1/relations/u%201/level', { level: 'ACQUAINTANCE' }]]);
    expect(result.ok && result.data?.effectiveLevel).toBe('ACQUAINTANCE');
  });

  test('annuler le lien envoie PUBLIC ; un refus remonte tel quel', async () => {
    const failure = { ok: false as const, status: 400, error: 'Une montée se demande', code: 'RELATION_NOT_A_DROP' };
    const { transport, requests } = fakeTransport(failure);
    expect(await lowerRelation({ source: 'gateway', transport }, { userId: 'u1', level: 'PUBLIC' })).toEqual(failure);
    expect(requests[0]?.body).toEqual({ level: 'PUBLIC' });
  });
});

describe('la porte de montée (#14910) — `canRaise` et `raiseBlockedUntil` de GET /relations/:userId', () => {
  test('lus quand ils sont servis, null sinon (passerelle d’avant)', async () => {
    const served = fakeTransport({ ok: true, data: servedLink({ canRaise: false, raiseBlockedUntil: '2026-12-01T00:00:00.000Z' }) });
    expect(await loadRelationRaiseGate({ source: 'gateway', transport: served.transport }, 'u 1')).toEqual({
      ok: true,
      data: { canRaise: false, raiseBlockedUntil: '2026-12-01T00:00:00.000Z', accessLevel: 'FRIEND' },
    });
    expect(served.requests.map((r) => [r.method, r.path])).toEqual([['GET', '/api/v1/relations/u%201']]);
    const old = fakeTransport({ ok: true, data: { userId: 'u1', effectiveLevel: 'FRIEND' } });
    expect(await loadRelationRaiseGate({ source: 'gateway', transport: old.transport }, 'u1')).toEqual({ ok: true, data: { canRaise: null, raiseBlockedUntil: null, accessLevel: 'FRIEND' } });
  });

  test('`accessLevel` (#16623) : le verdict servi pour les outils de cercle, le lien réel chez une passerelle d’avant, PUBLIC s’il est illisible', async () => {
    const gate = async (data: unknown) => {
      const { transport } = fakeTransport({ ok: true, data });
      const result = await loadRelationRaiseGate({ source: 'gateway', transport }, 'u1');
      return result.ok ? result.data.accessLevel : 'échec';
    };
    expect(await gate({ userId: 'u1', effectiveLevel: 'PUBLIC', accessLevel: 'BLOOD' })).toBe('BLOOD');
    expect(await gate({ userId: 'u1', effectiveLevel: 'CLOSE' })).toBe('CLOSE');
    expect(await gate({ userId: 'u1', effectiveLevel: 'PUBLIC', accessLevel: 'GALAXY' })).toBe('PUBLIC');
    expect(await gate({ userId: 'u1', accessLevel: 'ATOM' })).toBe('PUBLIC');
  });

  test('décodés sur le lien quand ils sont servis, sans clé sinon', () => {
    const link = decodeRelationLink(servedLink({ canRaise: true, raiseBlockedUntil: '2026-12-01T00:00:00.000Z' }));
    expect(link?.raiseBlockedUntil).toBe('2026-12-01T00:00:00.000Z');
    expect(link?.canRaise).toBe(true);
    expect(Object.keys(decodeRelationLink(servedLink()) ?? {})).not.toContain('raiseBlockedUntil');
    expect(Object.keys(decodeRelationLink(servedLink({ canRaise: 'yes' })) ?? {})).not.toContain('canRaise');
  });

  test('sa clé vit dans la famille `friends`', () => {
    expect(relationRaiseGateQueryKey('u1').slice(0, FRIENDS_QUERY_PREFIX.length)).toEqual([...FRIENDS_QUERY_PREFIX]);
  });

  test('la sortie volontaire (#14684) : autoExit et autoExitAvailable lus quand servis, null chez une passerelle d’avant ou illisibles', async () => {
    const served = fakeTransport({ ok: true, data: { userId: 'u1', effectiveLevel: 'PUBLIC', autoExit: true, autoExitAvailable: true } });
    expect(await loadRelationRaiseGate({ source: 'gateway', transport: served.transport }, 'u1')).toEqual({
      ok: true,
      data: { canRaise: null, raiseBlockedUntil: null, accessLevel: 'PUBLIC', autoExit: true, autoExitAvailable: true },
    });
    const old = fakeTransport({ ok: true, data: { userId: 'u1', effectiveLevel: 'PUBLIC' } });
    expect(await loadRelationRaiseGate({ source: 'gateway', transport: old.transport }, 'u1')).toEqual({
      ok: true,
      data: { canRaise: null, raiseBlockedUntil: null, accessLevel: 'PUBLIC', autoExit: null, autoExitAvailable: null },
    });
    const unreadable = fakeTransport({ ok: true, data: { userId: 'u1', effectiveLevel: 'PUBLIC', autoExit: 'oui', autoExitAvailable: 1 } });
    expect(await loadRelationRaiseGate({ source: 'gateway', transport: unreadable.transport }, 'u1')).toEqual({
      ok: true,
      data: { canRaise: null, raiseBlockedUntil: null, accessLevel: 'PUBLIC', autoExit: null, autoExitAvailable: null },
    });
  });
});

/**
 * UNE LECTURE PARTAGÉE DE MES LIENS (#26653) — relus quatre fois par session par des écrans qui se suivent.
 */
describe('mes liens ne se relisent que s’ils ont pu changer', () => {
  const MINUTE = 60_000;
  const opened = () => {
    const { transport, requests } = fakeTransport({ ok: true, data: [servedLink()] });
    const client = new QueryClient();
    const open = async (): Promise<void> => {
      const stop = new QueryObserver(client, relationLinksQueryOptions({ source: 'gateway', transport })).subscribe(() => undefined);
      for (let i = 0; i < 20 && client.isFetching() > 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
      stop();
    };
    const aged = (ms: number): void => void client.setQueryData(RELATION_LINKS_QUERY_KEY, client.getQueryData(RELATION_LINKS_QUERY_KEY), { updatedAt: Date.now() - ms });
    return { client, open, aged, requests };
  };

  test('la liste, un fil puis l’écran Moi : UNE lecture', async () => {
    const { open, aged, requests } = opened();
    await open();
    aged(MINUTE);
    await open();
    aged(4 * MINUTE);
    await open();
    expect(requests).toHaveLength(1);
  });

  test('une demande d’amitié qui bouge, ou cinq minutes, les relisent', async () => {
    const { client, open, aged, requests } = opened();
    await open();
    await client.invalidateQueries({ queryKey: FRIENDS_QUERY_PREFIX });
    await open();
    expect(requests).toHaveLength(2);
    aged(5 * MINUTE + 1);
    await open();
    expect(requests).toHaveLength(3);
  });
});
