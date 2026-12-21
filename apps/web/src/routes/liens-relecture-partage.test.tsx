import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { ShareLinkUpdateOutcome } from '@/lib/api/link-actions';
import type { ShareLinkStats } from '@/lib/api/link-stats';
import type { MyShareLink, ShareLinkPolicy } from '@/lib/api/links';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadInviteCatalog } from '@/lib/i18n-invite-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { createActMounter, typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ConfigurationCard, InviteLinkCard, LinkStatTiles, ShareLinkEntries } from './share-link-detail-parts';
import { EditLinkForm } from './share-link-edit';
import { ShareLinkMeasures } from './share-link-measures';
import type { MeasureQuery } from './tracking-link-measures';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click: press, submit, settle } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/links/share/mshy_l1' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadInviteCatalog('fr'), loadLinkFamiliesCatalog('fr')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  installHapticsDriver(null);
});

const noop = () => undefined;
const plain = (html: string) => html.replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ');
const NOW = new Date('2026-09-24T12:00:00.000Z');

const POLICY: ShareLinkPolicy = {
  maxConcurrentUsers: 50,
  requireAccount: false,
  requireNickname: true,
  requireEmail: false,
  requireBirthday: false,
  allowAnonymousMessages: true,
  allowAnonymousImages: true,
  allowAnonymousFiles: false,
  allowViewHistory: true,
  allowedLanguages: [],
};

const link = (overrides: Partial<MyShareLink> = {}): MyShareLink => ({
  id: 'l1',
  linkId: 'mshy_l1',
  identifier: null,
  name: 'Nova Club — Discord',
  isActive: true,
  currentUses: 412,
  maxUses: null,
  expiresAt: null,
  createdAt: '2026-09-02T09:00:00.000Z',
  conversationTitle: 'Nova Club',
  conversationId: 'conv-nova',
  inactiveReason: null,
  description: null,
  policy: POLICY,
  ...overrides,
});

const card = (value: MyShareLink) => renderToStaticMarkup(<InviteLinkCard language="fr" link={value} url="https://meeshy.me/chat/mshy_l1" copied={false} onShare={noop} onCopy={noop} onCode={noop} onEdit={noop} />);
const heroName = (html: string) => {
  const found = /data-share-link-hero[^>]*aria-label="([^"]+)"|aria-label="([^"]+)"[^>]*data-share-link-hero/u.exec(html);
  return found?.[1] ?? found?.[2] ?? '';
};

describe('le billet se titre par le nom du lien, et mène à sa conversation', () => {
  test('deux liens vers la même conversation ont deux titres', () => {
    const first = card(link({ name: 'Discord' }));
    const second = card(link({ name: 'Newsletter' }));
    expect(first).toMatch(/data-share-link-conversation[^>]*>Discord</u);
    expect(second).toMatch(/data-share-link-conversation[^>]*>Newsletter</u);
  });

  test('sous le titre, « Mène à » nomme le groupe et ouvre la conversation', () => {
    const html = card(link());
    const leads = /<a[^>]*data-share-link-leads-to[^>]*>/u.exec(html)?.[0] ?? '';
    expect(leads).toContain('href="/c/conv-nova"');
    expect(leads).toContain('Mène à Nova Club');
    expect(html).toContain('min-height:44px');
  });

  test('sans conversation connue, « Mène à » reste un texte', () => {
    const html = card(link({ conversationId: null }));
    expect(html).not.toMatch(/<a[^>]*data-share-link-leads-to/u);
    expect(plain(html)).toContain('Mène à Nova Club');
  });

  test('sans conversation nommée, le billet ne dit pas qu’il mène à lui-même', () => {
    expect(card(link({ conversationTitle: null }))).not.toContain('data-share-link-leads-to');
    expect(card(link({ conversationTitle: '' }))).not.toContain('data-share-link-leads-to');
  });

  test('le nom accessible du billet : le nom du lien, l’adresse, l’état', () => {
    expect(heroName(card(link({ isActive: false })))).toBe('Nova Club — Discord, meeshy.me/chat/mshy_l1, Inactif');
  });

  test('le billet ne renvoie plus à une configuration « ci-dessous »', () => {
    expect(card(link())).not.toContain('data-share-link-effect');
  });
});

describe('les entrées se disent toujours sous l’interrupteur', () => {
  test('un lien illimité avec 3 entrées affiche 3, sans jauge', () => {
    const html = renderToStaticMarkup(<ShareLinkEntries language="fr" link={link({ currentUses: 3, maxUses: null })} now={NOW} />);
    expect(html).toContain('data-share-link-entries');
    expect(plain(html)).toMatch(/\b3\b/u);
    expect(html).not.toContain('data-kit-meter');
  });

  test('un lien expiré porte le badge d’erreur', () => {
    const html = renderToStaticMarkup(<ShareLinkEntries language="fr" link={link({ expiresAt: '2026-09-01T10:00:00.000Z' })} now={NOW} />);
    expect(html).toMatch(/data-share-link-expiry="expired"[^>]*|data-kind="err"/u);
    expect(plain(html)).toContain('Lien expiré');
  });

  test('un lien que le billet dit déjà expiré ne le redit pas en badge', () => {
    const html = renderToStaticMarkup(<ShareLinkEntries language="fr" link={link({ isActive: false, expiresAt: '2026-09-01T10:00:00.000Z', inactiveReason: 'LINK_EXPIRED' })} now={NOW} />);
    expect(html).not.toContain('data-share-link-expiry');
    expect(plain(html)).not.toContain('Lien expiré');
  });

  test('une échéance proche passe à l’avertissement, une lointaine reste neutre, sans échéance rien', () => {
    expect(renderToStaticMarkup(<ShareLinkEntries language="fr" link={link({ expiresAt: '2026-09-27T10:00:00.000Z' })} now={NOW} />)).toContain('Expire dans 3 jours');
    expect(renderToStaticMarkup(<ShareLinkEntries language="fr" link={link({ expiresAt: '2026-09-27T10:00:00.000Z' })} now={NOW} />)).toContain('data-kind="warn"');
    expect(renderToStaticMarkup(<ShareLinkEntries language="fr" link={link({ expiresAt: '2026-12-27T10:00:00.000Z' })} now={NOW} />)).toContain('data-kind="neutral"');
    expect(renderToStaticMarkup(<ShareLinkEntries language="fr" link={link()} now={NOW} />)).not.toContain('data-share-link-expiry');
  });

  test('en arabe, le badge accorde le nombre de jours : deux, trois, onze, cent', async () => {
    await loadInviteCatalog('ar');
    const badge = (expiresAt: string) => plain(renderToStaticMarkup(<ShareLinkEntries language="ar" link={link({ expiresAt })} now={NOW} />));
    expect(badge('2026-09-26T13:00:00.000Z')).toContain('ينتهي خلال يومين');
    expect(badge('2026-09-27T13:00:00.000Z')).toMatch(/ينتهي خلال \S+ أيام/u);
    expect(badge('2026-10-05T13:00:00.000Z')).toMatch(/ينتهي خلال \S+ يومًا/u);
    expect(badge('2027-01-02T13:00:00.000Z')).toMatch(/ينتهي خلال \S+ يوم(?!ًا)/u);
  });

  test('la configuration ne redit ni les entrées ni l’échéance', () => {
    const html = renderToStaticMarkup(<ConfigurationCard language="fr" policy={POLICY} />);
    expect(html).not.toContain('data-share-link-config="uses"');
    expect(html).not.toContain('data-share-link-config="expires"');
  });
});

describe('Visites · Arrivées · Sans compte, en chiffres du kit', () => {
  const STATS: ShareLinkStats = { visits: 1284, arrivals: 412, anonymousArrivals: 157, arrivalsByLanguage: [], arrivalsByCountry: [], recentArrivals: [] };

  test('trois chiffres du kit, marqués, « Sans compte » mis en avant', () => {
    const html = renderToStaticMarkup(<LinkStatTiles language="fr" stats={STATS} />);
    expect(html.match(/data-kit-figure=""/gu)?.length).toBe(3);
    expect(html).toContain('data-share-link-stat="visits"');
    expect(html).toMatch(/data-share-link-stat="anonymous"[\s\S]*?data-emphasized=""/u);
  });

  test('première lecture : les chiffres scintillent', () => {
    expect(renderToStaticMarkup(<LinkStatTiles language="fr" stats={undefined} />)).toContain('data-state="loading"');
  });
});

const query = <T,>(over: Partial<MeasureQuery<T>> = {}): MeasureQuery<T> => ({ data: undefined, isPending: false, isError: false, isFetching: false, refetch: () => undefined, ...over });

describe('une lecture des mesures qui échoue le dit une fois, sur son sujet', () => {
  test('échec : ni « pas encore mesuré », ni « vos liens », mais « Impossible de charger les mesures »', async () => {
    const host = await mount(<ShareLinkMeasures language="fr" link={link()} stats={query<ShareLinkStats | null>({ isError: true })} now={NOW} />);
    expect(host.querySelector('[data-share-link-stats-unavailable]')).toBeNull();
    expect(host.textContent).not.toContain('vos liens');
    expect(host.textContent).toContain('Impossible de charger les mesures');
  });

  test('route absente : « Pas encore mesuré », sans rangée d’échec', async () => {
    const host = await mount(<ShareLinkMeasures language="fr" link={link()} stats={query<ShareLinkStats | null>({ data: null })} now={NOW} />);
    expect(host.querySelector('[data-share-link-stats-unavailable]')).not.toBeNull();
    expect(host.querySelector('[data-links-section-error]')).toBeNull();
  });

  test('« Réessayer » relance et s’occupe pendant la relecture', async () => {
    const retried: string[] = [];
    const host = await mount(<ShareLinkMeasures language="fr" link={link()} stats={query<ShareLinkStats | null>({ isError: true, isFetching: true, refetch: () => retried.push('stats') })} now={NOW} />);
    const retry = host.querySelector<HTMLButtonElement>('[data-links-section-retry]');
    expect(retry?.getAttribute('aria-busy')).toBe('true');
    await press(retry);
  });
});

const cuesHeard = (): HapticCue[] => {
  const cues: HapticCue[] = [];
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  return cues;
};

const mountForm = (outcome: ShareLinkUpdateOutcome) =>
  mount(<EditLinkForm language="fr" link={link()} policy={POLICY} now={() => NOW} onSave={async () => outcome} onToggleActive={noop} onDelete={noop} />);

const submitForm = async (host: HTMLElement) => {
  typeInto(host.querySelector('#link-edit-name'), 'Autre nom');
  await submit(host);
};

describe('la feuille « Modifier » dit son issue en elle-même', () => {
  test('sans changement, Enregistrer est éteint', async () => {
    const host = await mountForm('done');
    expect(host.querySelector<HTMLButtonElement>('[data-share-link-save]')?.disabled).toBe(true);
    typeInto(host.querySelector('#link-edit-name'), 'Autre nom');
    await settle();
    expect(host.querySelector<HTMLButtonElement>('[data-share-link-save]')?.disabled).toBe(false);
  });

  test('un refus rend une note d’erreur dans la feuille, et vibre', async () => {
    const cues = cuesHeard();
    const host = await mountForm('failed');
    await submitForm(host);
    expect(host.querySelector('[data-share-link-save-note]')?.textContent).toContain('Les modifications n’ont pas été enregistrées.');
    expect(cues).toContain('warning');
  });

  test('hors ligne : la note le dit', async () => {
    const host = await mountForm('offline');
    await submitForm(host);
    expect(host.querySelector('[data-share-link-save-note]')).not.toBeNull();
  });

  test('enregistré : le succès vibre, sans note', async () => {
    const cues = cuesHeard();
    const host = await mountForm('done');
    await submitForm(host);
    expect(cues).toContain('success');
    expect(host.querySelector('[data-share-link-save-note]')).toBeNull();
  });
});
