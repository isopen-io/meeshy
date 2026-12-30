import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import type { Referral } from '@/lib/api/affiliate-tokens';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { createActMounter, typeInto } from '@/test-support/act-mount';
import type { RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubOnline } from '@/test-support/navigator-online';

import AffiliateLinksScreen, { ReferralList } from './affiliate-links';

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
  installHapticsDriver(null);
  appQueryClient.clear();
});

const cuesHeard = (): HapticCue[] => {
  const cues: HapticCue[] = [];
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  return cues;
};

const flush = async () => {
  await act(async () => {
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  });
};

const openPage = async () => {
  const host = await mounter.mount(<AffiliateLinksScreen />);
  for (let attempt = 0; attempt < 40 && host.querySelector('[data-affiliate-links] [data-row-action="more"]') === null; attempt += 1) await mounter.settle();
  for (let attempt = 0; attempt < 5; attempt += 1) await mounter.settle();
  return host;
};

const sheet = () => document.querySelector('dialog[data-affiliate-invite-sheet]');

describe('« Inviter quelqu’un » passe avant la liste paginée', () => {
  test('dans l’ordre du DOM, l’invitation précède les liens, titrés « Mes liens » avec leur compte', async () => {
    const host = await openPage();
    const invite = host.querySelector('[data-affiliate-invite]');
    const links = host.querySelector('[data-affiliate-links]');
    expect(invite?.compareDocumentPosition(links as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const heading = host.querySelector('[data-affiliate-links-header]');
    expect(heading?.textContent).toContain('Mes liens');
    expect(heading?.textContent).toContain('2');
  });

  test('le nombre de liens ne se dit qu’une fois : dans l’en-tête, sans tuile « Liens »', async () => {
    const host = await openPage();
    expect(host.querySelector('[data-family-stat="links"]')).toBeNull();
  });
});

describe('la feuille « Inviter quelqu’un » dit son échec en elle-même', () => {
  test('hors ligne : le texte d’échec est dans la feuille, et la page vibre d’un avertissement', async () => {
    const host = await openPage();
    await act(async () => void host.querySelector<HTMLButtonElement>('[data-affiliate-invite] button')?.click());
    await flush();
    const cues = cuesHeard();
    restores.push(stubOnline(false));
    typeInto(sheet()?.querySelector<HTMLInputElement>('input[type="email"]') ?? null, 'lea@exemple.fr');
    await act(async () => void sheet()?.querySelector<HTMLButtonElement>('[data-affiliate-invite-send] button, button[data-affiliate-invite-send]')?.click());
    await flush();
    expect(sheet()?.querySelector('[data-field-error]')?.textContent).toBe('Hors ligne : reconnecte-toi pour envoyer l’invitation.');
    expect(cues).toContain('warning');
  });
});

describe('les filleuls : un compte, cinq rangées, puis « Tout voir »', () => {
  const referrals = (count: number): readonly Referral[] =>
    Array.from({ length: count }, (_, index) => ({ id: `r${index}`, name: `Filleul ${index}`, username: `f${index}`, status: 'completed', createdAt: null }));

  test('sept filleuls : cinq rangées, et « Tout voir » déplie les deux autres', async () => {
    const host = await mounter.mount(<ReferralList language="fr" referrals={referrals(7)} />);
    expect(host.querySelectorAll('[data-referral]').length).toBe(5);
    const more = host.querySelector<HTMLButtonElement>('[data-referrals-more] button, button[data-referrals-more]');
    expect(more?.textContent).toContain('Tout voir');
    await mounter.click(more);
    expect(host.querySelectorAll('[data-referral]').length).toBe(7);
    expect(host.querySelector('[data-referrals-more]')?.textContent).toContain('Voir moins');
  });

  test('« Tout voir » se pose dans l’en-tête des filleuls, à côté de leur compte, comme sur iOS', async () => {
    const host = await mounter.mount(<ReferralList language="fr" referrals={referrals(7)} />);
    const header = host.querySelector('[data-kit-section-header]');
    expect(header?.textContent).toContain('Mes filleuls');
    expect(header?.querySelector('[data-kit-section-count]')?.textContent).toBe('7');
    expect(header?.querySelector('[data-referrals-more]')?.textContent).toContain('Tout voir');
  });

  test('cinq filleuls ou moins : ni « Tout voir », ni « Voir moins », ni compte de ce qui se voit déjà', () => {
    const markup = renderToStaticMarkup(<ReferralList language="fr" referrals={referrals(5)} />);
    expect(markup).not.toContain('data-referrals-more');
    expect(markup).not.toContain('data-kit-section-count');
  });
});

describe('supprimer un lien de parrainage se sent', () => {
  test('un lien supprimé confirme par une vibration de succès', async () => {
    const host = await openPage();
    await mounter.click(host.querySelector<HTMLElement>('[data-affiliate-links] [data-row-action="more"]'));
    await mounter.click(host.querySelector<HTMLElement>('[data-affiliate-links] [data-row-action="delete"]'));
    const cues = cuesHeard();
    await mounter.click(document.querySelector<HTMLElement>('[data-confirm-dialog="deleteAffiliateToken"] [data-confirm="confirm"]'));
    for (let attempt = 0; attempt < 5; attempt += 1) await mounter.settle();
    expect(cues).toEqual(['success']);
  });
});
