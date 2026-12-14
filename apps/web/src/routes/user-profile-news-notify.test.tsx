import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { personSettingsQueryKey } from '@/lib/relations/person-settings';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProfileCardSection } from './user-profile-card';
import { ProfileNewsNotifyRow } from './user-profile-news-notify';

/**
 * **« NOTIFICATIONS DE SES NOUVEAUTÉS », SUR SA FICHE** (#23368, iso `ProfileNewsNotifyRow` iOS, #19433) —
 * la rangée n'existe que lorsque la passerelle sert le choix (#19434) ; elle bascule au geste, écrit
 * `{ newsNotify }` seul, rend l'état d'avant sur un refus et le dit.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click, settle } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadCirclesCatalog('fr'), loadInterfaceCatalog('fr')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  appQueryClient.clear();
});

const ADA = 'u-ada';

function scripted(served: Readonly<Record<string, unknown>>, put: () => Promise<ApiResult<unknown>> = async () => ({ ok: true, data: served })) {
  const requests: HttpRequest[] = [];
  const transport = (async () => ({ ok: true, data: null })) as unknown as HttpTransport;
  transport.request = (async (req: HttpRequest) => {
    requests.push(req);
    return req.method === 'PUT' ? put() : { ok: true, data: { userId: ADA, bringBlocked: false, talkieBlocked: false, ...served } };
  }) as HttpTransport['request'];
  return { deps: { source: 'gateway' as const, transport }, requests };
}

const row = (node: HTMLElement) => node.querySelector<HTMLElement>('[data-profile-card-news]');
const puts = (requests: readonly HttpRequest[]) => requests.filter((req) => req.method === 'PUT').map((req) => req.body);

describe('Notifications de ses nouveautés', () => {
  test('ABSENTE quand le serveur ne sert pas le choix (serveur antérieur à #19434)', async () => {
    const { deps } = scripted({});
    const node = await mount(<ProfileNewsNotifyRow language="fr" userId={ADA} onNotice={() => undefined} deps={deps} />);
    await settle();
    expect(row(node)).toBeNull();
  });

  test('servie, elle dit l’état effectif et se nomme', async () => {
    const { deps } = scripted({ newsNotify: true });
    const node = await mount(<ProfileNewsNotifyRow language="fr" userId={ADA} onNotice={() => undefined} deps={deps} />);
    await settle();
    expect(row(node)?.getAttribute('role')).toBe('switch');
    expect(row(node)?.getAttribute('aria-checked')).toBe('true');
    expect(row(node)?.textContent).toContain('Notifications de ses nouveautés');
  });

  test('basculer est OPTIMISTE et écrit `{ newsNotify }` seul', async () => {
    const { deps, requests } = scripted({ newsNotify: false }, async () => ({ ok: true, data: { userId: ADA, newsNotify: true } }));
    const node = await mount(<ProfileNewsNotifyRow language="fr" userId={ADA} onNotice={() => undefined} deps={deps} />);
    await settle();
    await click(row(node));
    expect(row(node)?.getAttribute('aria-checked')).toBe('true');
    expect(puts(requests)).toEqual([{ newsNotify: true }]);
    expect(appQueryClient.getQueryData(personSettingsQueryKey(ADA))).toMatchObject({ newsNotify: true });
  });

  test('un refus REND l’état d’avant et le dit', async () => {
    const notices: string[] = [];
    const { deps } = scripted({ newsNotify: true }, async () => ({ ok: false, status: 500, error: 'x' }));
    const node = await mount(<ProfileNewsNotifyRow language="fr" userId={ADA} onNotice={(text) => notices.push(text)} deps={deps} />);
    await settle();
    await click(row(node));
    expect(row(node)?.getAttribute('aria-checked')).toBe('true');
    expect(notices).toEqual(['Le réglage n’a pas pu être enregistré']);
  });

  test('basculer ne touche pas aux coupures voisines de la même fiche', async () => {
    appQueryClient.setQueryData(personSettingsQueryKey(ADA), { bringBlocked: true, talkieBlocked: false, togetherBlocked: false, listeningCategoryShared: true, newsNotify: true });
    const { deps } = scripted({ newsNotify: true }, async () => new Promise<ApiResult<unknown>>(() => undefined));
    const node = await mount(<ProfileNewsNotifyRow language="fr" userId={ADA} onNotice={() => undefined} deps={deps} />);
    await click(row(node));
    expect(appQueryClient.getQueryData(personSettingsQueryKey(ADA))).toMatchObject({ bringBlocked: true, listeningCategoryShared: true, newsNotify: false });
  });

  test('« Sa fiche » la range après « Son QR », comme iOS', async () => {
    const { deps } = scripted({ newsNotify: false });
    const node = await mount(
      <ProfileCardSection language="fr" username="ada" name="Ada" onSend={undefined} onCopied={() => undefined} prepareCode={() => new Promise(() => undefined)} newsNotify={{ userId: ADA, deps }} />,
    );
    await settle();
    const rows = [...node.querySelectorAll('[data-profile-card] [data-profile-card-qr], [data-profile-card] [data-profile-card-news]')].map((el) =>
      el.hasAttribute('data-profile-card-qr') ? 'qr' : 'news',
    );
    expect(rows).toEqual(['qr', 'news']);
  });

  test('« Ma fiche » ne la porte pas : on ne se suit pas soi-même', async () => {
    const node = await mount(<ProfileCardSection language="fr" username="moi" name="Moi" own onSend={undefined} onCopied={() => undefined} prepareCode={() => new Promise(() => undefined)} />);
    await settle();
    expect(row(node)).toBeNull();
  });
});
