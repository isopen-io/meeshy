import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { OpenCommunityView, ServedAddressView } from '@/lib/api/public-profile';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';
import { loadProfileNextCatalog } from '@/lib/i18n-profile-next-catalog';
import { createActMounter, buttonNamed } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProfileReachSection, type JoinOpenCommunity } from './user-profile-reach';

/**
 * **« SES ADRESSES » ET « SES COMMUNAUTÉS OUVERTES » (#19340)** — la Vitrine
 * d’un autre ne montre que ce que le serveur a servi pour notre cercle : pas
 * de titre, pas d’URL, pas de compte pour ce qui est fermé. Une adresse web
 * s’ouvre seulement après la feuille « Tu quittes Meeshy » ; une adresse non
 * web n’entre pas dans la vue (`decodePublicProfileView`).
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadProfileNextCatalog('fr');
  await loadCommunityMembershipCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let restoreWindowOpen: (() => void) | null = null;

afterEach(() => {
  unmountAll();
  restoreWindowOpen?.();
  restoreWindowOpen = null;
});

const text = (node: Element | null | undefined) => (node?.textContent ?? '').replace(/\s+/gu, ' ').trim();

const servedAddress = (over: Partial<ServedAddressView> = {}): ServedAddressView => ({
  id: 'a1',
  title: 'Portfolio',
  url: 'https://leo.example.org/portfolio',
  glyph: 'site',
  ...over,
});

const openCommunity = (over: Partial<OpenCommunityView> = {}): OpenCommunityView => ({
  id: 'c1',
  identifier: 'mshy_1',
  name: 'Photographes',
  avatar: null,
  memberCount: 42,
  isMember: false,
  ...over,
});

const renderReach = (addresses: readonly ServedAddressView[], openCommunities: readonly OpenCommunityView[], join?: JoinOpenCommunity | null, onAnnounce?: (message: string) => void) =>
  mount(
    <ProfileReachSection
      language="fr"
      addresses={addresses}
      openCommunities={openCommunities}
      {...(join === undefined ? {} : { join })}
      {...(onAnnounce === undefined ? {} : { onAnnounce })}
    />,
  );

/** Le contrôle qui porte un titre : bouton, lien ou billet, au texte ou à l’étiquette. */
const clickableFor = (host: ParentNode, needle: string): HTMLElement | null =>
  [...host.querySelectorAll<HTMLElement>('button, a, [role="button"]')].find(
    (element) => element.textContent?.includes(needle) === true || element.getAttribute('aria-label')?.includes(needle) === true,
  ) ?? null;

const stubWindowOpen = (): string[] => {
  const opened: string[] = [];
  const original = window.open;
  window.open = ((url?: string | URL) => {
    if (url !== undefined) opened.push(String(url));
    return null;
  }) as typeof window.open;
  restoreWindowOpen = () => {
    window.open = original;
  };
  return opened;
};

describe('ProfileReachSection — « Ses adresses »', () => {
  test('titre, titre d’adresse, hôte et compteur sur les adresses SERVIES seulement', async () => {
    const host = await renderReach(
      [
        servedAddress(),
        servedAddress({ id: 'a2', title: 'Musique', url: 'https://sound.example.org/leo', glyph: 'music' }),
        servedAddress({ id: 'a3', title: 'Boutique', url: 'https://shop.example.org/leo', glyph: 'shop' }),
      ],
      [],
    );
    expect(text(host)).toContain('Ses adresses');
    expect(text(host)).toContain('Portfolio');
    expect(text(host)).toContain('leo.example.org');
    expect(host.querySelectorAll('[data-profile-address]')).toHaveLength(3);
    expect(text(host)).not.toContain('Ses communautés ouvertes');
    expect(text(host)).not.toContain('Secrète');
  });

  test('les adresses rendues sont exactement celles passées — aucune autre n’est inventée', async () => {
    const host = await renderReach([servedAddress()], []);
    expect(text(host)).not.toContain('Adresse fermée');
    expect(text(host)).not.toContain('hidden.example.org');
  });
});

describe('ProfileReachSection — « Ses communautés ouvertes »', () => {
  test('nom, effectif et titre ; sans section adresses quand aucune n’est servie', async () => {
    const host = await renderReach([], [openCommunity()]);
    expect(text(host)).toContain('Ses communautés ouvertes');
    expect(text(host)).toContain('Photographes');
    expect(text(host)).toContain('42');
    expect(text(host)).not.toContain('Ses adresses');
  });

  test('membre : « Tu en fais partie », sans « Rejoindre » ; non-membre : bouton « Rejoindre »', async () => {
    const host = await renderReach(
      [],
      [
        openCommunity({ id: 'c1', name: 'Photographes', isMember: true }),
        openCommunity({ id: 'c2', identifier: 'mshy_2', name: 'Musiciens', memberCount: 7, isMember: false }),
      ],
    );
    expect(text(host)).toContain('Tu en fais partie');
    expect(text(host)).toContain('Musiciens');
    const joinButtons = [...host.querySelectorAll('button')].filter((button) => text(button) === 'Rejoindre');
    expect(joinButtons.length).toBe(1);
  });
});

describe('ProfileReachSection — le vide ne se peint pas', () => {
  test('listes vides : ni titre, ni compteur à zéro, ni vide annoncé', async () => {
    const host = await renderReach([], []);
    expect(text(host)).not.toContain('Ses adresses');
    expect(text(host)).not.toContain('Ses communautés ouvertes');
    expect(text(host)).not.toContain('0 visibles');
    expect(text(host)).not.toContain('Aucune adresse');
  });
});

describe('ProfileReachSection — la sortie de Meeshy', () => {
  test('une adresse web : la feuille « Tu quittes Meeshy » précède toute ouverture externe', async () => {
    const opened = stubWindowOpen();
    const host = await renderReach([servedAddress()], []);
    const row = clickableFor(host, 'Portfolio');
    expect(row).not.toBeNull();
    await click(row);
    expect(opened).toEqual([]);
    const sheet = host.querySelector('[data-confirm-dialog="leaveMeeshy"]');
    expect(sheet).not.toBeNull();
    expect(text(sheet)).toContain('Tu quittes Meeshy');
    expect(text(sheet)).toContain('leo.example.org');
    expect(buttonNamed(host, 'Continuer')).not.toBeNull();
    expect(buttonNamed(host, 'Annuler')).not.toBeNull();

    await click(buttonNamed(host, 'Annuler'));
    expect(opened).toEqual([]);
    expect(host.querySelector('[data-confirm-dialog="leaveMeeshy"]')).toBeNull();

    await click(clickableFor(host, 'Portfolio'));
    expect(opened).toEqual([]);
    await click(buttonNamed(host, 'Continuer'));
    expect(opened).toEqual(['https://leo.example.org/portfolio']);
    expect(host.querySelector('[data-confirm-dialog="leaveMeeshy"]')).toBeNull();
  });

  test('le lien suivi est celui qui s’ouvre, la feuille nomme l’hôte de l’adresse', async () => {
    const opened = stubWindowOpen();
    const host = await renderReach([servedAddress({ trackedPath: '/l/Ab3xYz' })], []);
    await click(clickableFor(host, 'Portfolio'));
    expect(text(host.querySelector('[data-confirm-dialog="leaveMeeshy"]'))).toContain('leo.example.org');
    await click(buttonNamed(host, 'Continuer'));
    expect(opened).toEqual(['/l/Ab3xYz']);
  });
});

describe('ProfileReachSection — « Rejoindre »', () => {
  const joinButton = (host: ParentNode) => [...host.querySelectorAll('button')].find((button) => text(button) === 'Rejoindre') ?? null;

  test('rejointe : « Tu en fais partie » remplace le bouton', async () => {
    const asked: string[] = [];
    const host = await renderReach([], [openCommunity()], async (community) => {
      asked.push(community.id);
      return { status: 'joined' };
    });
    await click(joinButton(host));
    expect(asked).toEqual(['c1']);
    expect(joinButton(host)).toBeNull();
    expect(text(host)).toContain('Tu en fais partie');
  });

  test('une communauté qui valide ses entrées : « Demande envoyée », jamais « Tu en fais partie »', async () => {
    const host = await renderReach([], [openCommunity()], async () => ({ status: 'requested' }));
    await click(joinButton(host));
    expect(text(host)).toContain('Demande envoyée');
    expect(text(host)).not.toContain('Tu en fais partie');
  });

  test('un échec se dit et rend le bouton', async () => {
    const said: string[] = [];
    const host = await renderReach([], [openCommunity()], async () => ({ status: 'offline' }), (message) => void said.push(message));
    await click(joinButton(host));
    expect(said).toEqual(['Hors ligne.']);
    expect(joinButton(host)).not.toBeNull();
  });

  test('sans compte, aucun « Rejoindre » qui n’aboutirait pas', async () => {
    const host = await renderReach([], [openCommunity()], null);
    expect(text(host)).toContain('Photographes');
    expect(joinButton(host)).toBeNull();
  });
});
