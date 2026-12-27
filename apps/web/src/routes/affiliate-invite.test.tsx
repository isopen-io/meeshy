import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { createActMounter, typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubOnline } from '@/test-support/navigator-online';
import type { RendreGlobal } from '@/test-support/global-patch';

import AffiliateLinksScreen from './affiliate-links';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const restores: RendreGlobal[] = [];

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadLinkFamiliesCatalog('fr')]);
  ensureHappyDomRegistered({ url: 'http://localhost/links/affiliate' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  sessionStore.setState({
    session: { status: 'authenticated', token: 'jwt', sessionToken: 's', expiresAt: Number.MAX_SAFE_INTEGER, user: { id: 'u1', username: 'aissa', displayName: 'Aïssa' } } as unknown as AuthenticatedSession,
  });
});
afterAll(async () => {
  sessionStore.setState({ session: { status: 'anonymous' } });
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  mounter.unmountAll();
  for (const restore of restores.splice(0).reverse()) restore();
  appQueryClient.clear();
});

const flush = async () => {
  await act(async () => {
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  });
};

const openSheet = async () => {
  const host = await mounter.mount(<AffiliateLinksScreen />);
  for (let attempt = 0; attempt < 40 && host.querySelector('[data-affiliate-invite] button') === null; attempt += 1) await mounter.settle();
  await act(async () => void host.querySelector<HTMLButtonElement>('[data-affiliate-invite] button')?.click());
  await flush();
  return host;
};

const sheet = () => document.querySelector('dialog[data-affiliate-invite-sheet]');
const field = () => sheet()?.querySelector<HTMLInputElement>('input[type="email"]') ?? null;
const send = async () => {
  await act(async () => void sheet()?.querySelector<HTMLButtonElement>('[data-affiliate-invite-send] button, button[data-affiliate-invite-send]')?.click());
  await flush();
};

describe('le parrainage offre « Inviter quelqu’un », comme ReferralInviteSheet', () => {
  test('le bouton ouvre une feuille avec un champ e-mail', async () => {
    await openSheet();
    expect(sheet()).not.toBeNull();
    expect(field()?.getAttribute('autocomplete')).toBe('email');
  });

  test('une adresse invalide s’écrit sous le champ, sans rien envoyer', async () => {
    await openSheet();
    typeInto(field(), 'pas-une-adresse');
    await send();
    expect(sheet()?.querySelector('[data-field-error]')?.textContent).toBe('Cette adresse e-mail n’est pas valide.');
  });

  test('une invitation envoyée ferme la feuille et le dit', async () => {
    const host = await openSheet();
    typeInto(field(), 'lea@exemple.fr');
    await send();
    await mounter.settle();
    expect(host.querySelector('[data-links-announcement]')?.textContent).toBe('Invitation envoyée à lea@exemple.fr');
  });

  test('hors ligne, le refus se dit en ton d’erreur, dans la feuille restée ouverte', async () => {
    await openSheet();
    restores.push(stubOnline(false));
    typeInto(field(), 'lea@exemple.fr');
    await send();
    expect(sheet()?.querySelector('[data-field-error]')?.textContent).toBe('Hors ligne : reconnecte-toi pour envoyer l’invitation.');
  });
});
