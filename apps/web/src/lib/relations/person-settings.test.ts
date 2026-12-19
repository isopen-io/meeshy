import { describe, expect, test } from 'bun:test';

import { RELATION_RITUAL_SHARES, relationPersonSettingsUpdateSchema } from '@meeshy/shared/types/relation-person-settings';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';

import { GRANTABLE_TEAM_SHARES, loadReceptionSettings, personSettingsQueryKey, setNewsNotify, setPersonSetting, TEAM_SHARES } from './person-settings';

/**
 * LES PRÉFÉRENCES DE RÉCEPTION PAR PERSONNE (#13936, #16638) — une lecture pour
 * la fiche entière, une écriture STRICTE d'un seul champ.
 */

const OTHER = '64b000000000000000000002';

function fakeTransport(result: ApiResult<unknown>) {
  const requests: HttpRequest[] = [];
  const transport = (async () => result) as unknown as HttpTransport;
  transport.request = (async (req: HttpRequest) => {
    requests.push(req);
    return result;
  }) as HttpTransport['request'];
  return { deps: { source: 'gateway' as const, transport }, requests };
}

const NO_TEAM_SHARE = { listeningTitleShared: false, locationShared: false, locationHistoryShared: false, proximityShared: false } as const;

describe('les préférences de réception', () => {
  test('une seule lecture rend le Bring ET le talkie', async () => {
    const { deps, requests } = fakeTransport({ ok: true, data: { userId: OTHER, bringBlocked: true, talkieBlocked: false, locationShared: true } });
    expect(await loadReceptionSettings(deps, OTHER)).toEqual({ ok: true, data: { bringBlocked: true, talkieBlocked: false, togetherBlocked: false, listeningCategoryShared: false, ...NO_TEAM_SHARE, locationShared: true, newsNotify: null } });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: 'GET', path: `/api/v1/relations/${OTHER}/settings` });
  });

  test('un réglage absent ou illisible se lit « non coupé » : la valeur par défaut du serveur', async () => {
    const { deps } = fakeTransport({ ok: true, data: { talkieBlocked: 'oui', listeningCategoryShared: 'oui' } });
    expect(await loadReceptionSettings(deps, OTHER)).toEqual({ ok: true, data: { bringBlocked: false, talkieBlocked: false, togetherBlocked: false, listeningCategoryShared: false, ...NO_TEAM_SHARE, newsNotify: null } });
  });

  test('la catégorie de mon écoute se lit ACCORDÉE seulement sur un `true` explicite (#16831)', async () => {
    const { deps } = fakeTransport({ ok: true, data: { userId: OTHER, bringBlocked: false, talkieBlocked: false, listeningCategoryShared: true, newsNotify: null } });
    expect(await loadReceptionSettings(deps, OTHER)).toEqual({ ok: true, data: { bringBlocked: false, talkieBlocked: false, togetherBlocked: false, listeningCategoryShared: true, ...NO_TEAM_SHARE, newsNotify: null } });
  });

  test('accorder la catégorie de mon écoute n’écrit QUE ce champ', async () => {
    const { deps, requests } = fakeTransport({ ok: true, data: { userId: OTHER, listeningCategoryShared: true, newsNotify: null } });
    await setPersonSetting(deps, OTHER, 'listeningCategoryShared', true);
    expect(requests[0]!.body).toEqual({ listeningCategoryShared: true });
  });

  test('l’écriture ne porte QUE le champ réglé (corps strict)', async () => {
    const { deps, requests } = fakeTransport({ ok: true, data: { userId: OTHER, bringBlocked: false, talkieBlocked: true } });
    expect(await setPersonSetting(deps, OTHER, 'talkieBlocked', true)).toEqual({ ok: true, data: { bringBlocked: false, talkieBlocked: true, togetherBlocked: false, listeningCategoryShared: false, ...NO_TEAM_SHARE, newsNotify: null } });
    expect(requests[0]).toMatchObject({ method: 'PUT', path: `/api/v1/relations/${OTHER}/settings`, body: { talkieBlocked: true } });
    expect(Object.keys(requests[0]!.body as object)).toEqual(['talkieBlocked']);
  });

  test('un refus remonte tel quel', async () => {
    const { deps } = fakeTransport({ ok: false, status: 403, error: 'non' });
    expect(await setPersonSetting(deps, OTHER, 'bringBlocked', true)).toEqual({ ok: false, status: 403, error: 'non' });
  });

  test('la clé de cache est par personne', () => {
    expect(personSettingsQueryKey(OTHER)).not.toEqual(personSettingsQueryKey('x'));
  });
  test('les invitations « ensemble » coupées se lisent sur un `true` explicite, et s’écrivent seules (#17023)', async () => {
    const { deps, requests } = fakeTransport({ ok: true, data: { userId: OTHER, togetherBlocked: true } });
    expect(await setPersonSetting(deps, OTHER, 'togetherBlocked', true)).toEqual({
      ok: true,
      data: { bringBlocked: false, talkieBlocked: false, togetherBlocked: true, listeningCategoryShared: false, ...NO_TEAM_SHARE, newsNotify: null },
    });
    expect(requests[0]!.body).toEqual({ togetherBlocked: true });
  });
  test('les quatre partages du rituel se lisent « non accordés » sans `true` explicite (#16864)', async () => {
    const { deps } = fakeTransport({ ok: true, data: { userId: OTHER, locationShared: true, proximityShared: 'oui' } });
    const result = await loadReceptionSettings(deps, OTHER);
    expect(result).toMatchObject({ ok: true, data: { listeningTitleShared: false, locationShared: true, locationHistoryShared: false, proximityShared: false } });
  });

  test('les partages sont ceux du contrat partagé, dans l’ordre du rituel', () => {
    expect(TEAM_SHARES).toEqual(['listeningTitleShared', 'locationShared', 'locationHistoryShared', 'proximityShared']);
    expect([...TEAM_SHARES]).toEqual([...RELATION_RITUAL_SHARES]);
  });

  test('chaque partage offert à l’accord, le contrat de `PUT` l’accepte à `true` (#16642)', () => {
    expect(GRANTABLE_TEAM_SHARES.filter((share) => !relationPersonSettingsUpdateSchema.safeParse({ [share]: true }).success)).toEqual([]);
  });

  test('accorder un partage n’écrit QUE ce champ, à `true`', async () => {
    const { deps, requests } = fakeTransport({ ok: true, data: { userId: OTHER, locationShared: true } });
    await setPersonSetting(deps, OTHER, 'locationShared', true);
    expect(requests[0]).toMatchObject({ method: 'PUT', path: `/api/v1/relations/${OTHER}/settings`, body: { locationShared: true } });
    expect(Object.keys(requests[0]!.body as object)).toEqual(['locationShared']);
  });
});

/**
 * « NOTIFICATIONS DE SES NOUVEAUTÉS » (#23368, serveur #19434) — l'état EFFECTIF que la passerelle
 * sert. Absent (serveur antérieur) : `null`, et la fiche ne montre pas l'interrupteur.
 */
describe('les nouveautés d’une personne', () => {
  test('servies, elles se lisent telles quelles, `true` comme `false`', async () => {
    const on = fakeTransport({ ok: true, data: { userId: OTHER, newsNotify: true } });
    const off = fakeTransport({ ok: true, data: { userId: OTHER, newsNotify: false } });
    expect(await loadReceptionSettings(on.deps, OTHER)).toMatchObject({ ok: true, data: { newsNotify: true } });
    expect(await loadReceptionSettings(off.deps, OTHER)).toMatchObject({ ok: true, data: { newsNotify: false } });
  });

  test('absentes ou illisibles, elles se lisent `null` : rien n’est promis', async () => {
    const absent = fakeTransport({ ok: true, data: { userId: OTHER } });
    const garbled = fakeTransport({ ok: true, data: { userId: OTHER, newsNotify: 'oui' } });
    expect(await loadReceptionSettings(absent.deps, OTHER)).toMatchObject({ ok: true, data: { newsNotify: null } });
    expect(await loadReceptionSettings(garbled.deps, OTHER)).toMatchObject({ ok: true, data: { newsNotify: null } });
  });

  test('l’écriture ne porte QUE `newsNotify`', async () => {
    const { deps, requests } = fakeTransport({ ok: true, data: { userId: OTHER, newsNotify: false } });
    expect(await setNewsNotify(deps, OTHER, false)).toMatchObject({ ok: true, data: { newsNotify: false } });
    expect(requests[0]).toMatchObject({ method: 'PUT', path: `/api/v1/relations/${OTHER}/settings`, body: { newsNotify: false } });
    expect(Object.keys(requests[0]!.body as object)).toEqual(['newsNotify']);
  });

  test('un refus remonte tel quel', async () => {
    const { deps } = fakeTransport({ ok: false, status: 404, error: 'Personne introuvable' });
    expect(await setNewsNotify(deps, OTHER, true)).toEqual({ ok: false, status: 404, error: 'Personne introuvable' });
  });
});
