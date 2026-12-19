import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import { loadLocalTimeCatalog } from '@/lib/i18n-local-time-catalog';
import { clearLocalTimeZone, receiveLocalTimeZone } from '@/lib/local-time/local-time-live';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadLocalTimeLine } from './thread-local-time-line';

/**
 * L'HEURE LOCALE D'UN AMI DANS L'EN-TÊTE D'UN DIRECT (#18739, TEL-03) — « Il est 3:10 chez Awa » sous son nom,
 * seulement quand son décalage diffère du mien à l'instant ; rien sinon, rien dans un groupe, et la ligne s'efface
 * à `local-time:cleared`. Jamais un message de la conversation.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadLocalTimeCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const AWA = 'b'.repeat(24);
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
const tokyoClock = (): string => new Intl.DateTimeFormat('fr', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Tokyo' }).format(Date.now());

describe('la ligne de l’heure locale dans l’en-tête', () => {
  test('un fuseau qui diffère du mien se dit sous le nom, avec son glyphe muet, puis s’efface', async () => {
    const client = new QueryClient();
    receiveLocalTimeZone(client, { userId: AWA, timeZone: 'Asia/Tokyo' });
    const host = await mount(<ThreadLocalTimeLine userId={AWA} name="Awa" language="fr" client={client} mine="America/New_York" />);
    await settle();
    const line = host.querySelector('[data-thread-local-time]');
    expect(line?.textContent).toBe(`Il est ${tokyoClock()} chez Awa`);
    expect(line?.querySelector('[data-local-time-glyph]')?.getAttribute('aria-hidden')).toBe('true');
    await act(async () => clearLocalTimeZone(client, AWA));
    await settle();
    expect(host.querySelector('[data-thread-local-time]')).toBeNull();
  });

  test('la même heure que la mienne, même sous un autre identifiant : rien', async () => {
    const client = new QueryClient();
    receiveLocalTimeZone(client, { userId: AWA, timeZone: 'Asia/Tokyo' });
    const host = await mount(<ThreadLocalTimeLine userId={AWA} name="Awa" language="fr" client={client} mine="Asia/Tokyo" />);
    await settle();
    expect(host.innerHTML).toBe('');
    const seoul = await mount(<ThreadLocalTimeLine userId={AWA} name="Awa" language="fr" client={client} mine="Asia/Seoul" />);
    await settle();
    expect(seoul.innerHTML).toBe('');
  });

  test('sans fuseau servi, ou dans un groupe : rien', async () => {
    const empty = await mount(<ThreadLocalTimeLine userId={AWA} name="Awa" language="fr" client={new QueryClient()} mine="Europe/Paris" />);
    const group = await mount(<ThreadLocalTimeLine userId={undefined} name="Groupe" language="fr" client={new QueryClient()} mine="Europe/Paris" />);
    await settle();
    expect(empty.innerHTML).toBe('');
    expect(group.innerHTML).toBe('');
  });
});
