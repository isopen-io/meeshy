import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ServedProfileDecor } from '@meeshy/shared/types/profile-decor';
import type { RelationLevel } from '@meeshy/shared/types/relation';

import { VitrinePreview } from '@/components/vitrine-preview';
import { appQueryClient } from '@/lib/api/query-client';
import { RELATION_LINKS_QUERY_KEY, type RelationLink } from '@/lib/api/relations';
import { loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { localVitrineView, vitrineAddsBetween, vitrinePreviewOf } from '@/lib/profile/vitrine-preview';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { VitrinePreviewSheet } from './profile-vitrine-preview';

/**
 * **« VOIR COMME », EN FEUILLE (#19169)** — les onglets portent le compte de
 * personnes de chaque cercle (source owner-only : `relationLinksQueryOptions`),
 * la ligne « ce que chaque cercle ajoute » liste les ouvertures nouvelles du
 * niveau choisi, et le contour équipé se rejoue sur l’avatar. Sans liens
 * servis, les onglets peignent quand même, sans aucun compte inventé.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const noop = () => undefined;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/me' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  mounter.unmountAll();
  appQueryClient.clear();
});

const DECOR: ServedProfileDecor = {
  avatarRing: { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null },
  banner: null,
};

const PROFILE = {
  id: 'owner-1',
  username: 'aissa',
  displayName: 'Aïssa Ndiaye',
  avatar: null,
  bio: 'Designer sonore à Dakar.',
  profileDecor: DECOR,
} as const;

const link = (userId: string, effectiveLevel: RelationLevel): RelationLink => ({
  userId,
  effectiveLevel,
  grantedByMe: effectiveLevel,
  since: null,
  progress: { activeWeeks: 0, needed: null, missing: [] },
  eligibleFor: null,
});

const LINKS: readonly RelationLink[] = [
  link('u-1', 'COMMUNITY'),
  link('u-2', 'FRIEND'),
  link('u-3', 'FRIEND'),
  link('u-4', 'CLOSE'),
  link('u-5', 'PUBLIC'),
];

const text = (node: Element | null | undefined) => (node?.textContent ?? '').replace(/\s+/gu, ' ').trim();

const tabsOf = (host: ParentNode) => [...host.querySelectorAll<HTMLElement>('[role="tab"]')];

async function mountSheet() {
  const host = await mounter.mount(<VitrinePreviewSheet language="fr" profile={PROFILE} onClose={noop} />);
  await mounter.settleUntil(() => tabsOf(host).length === 6, 'les six onglets');
  return host;
}

const tabByLabel = (host: ParentNode, label: string) => tabsOf(host).find((tab) => text(tab).includes(label));

describe('les comptes par cercle sur les onglets (#19169)', () => {
  test('chaque onglet porte le nombre de personnes de son cercle, lu à l’effectif', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, LINKS);
    const host = await mountSheet();

    expect(text(tabByLabel(host, 'Communauté'))).toContain('1');
    expect(text(tabByLabel(host, 'Ami'))).toContain('2');
    expect(text(tabByLabel(host, 'Proche'))).toContain('1');
    expect(text(tabByLabel(host, 'Connaissance'))).toContain('0');
  });

  test('sans liens servis, les onglets peignent sans aucun compte inventé', async () => {
    const host = await mounter.mount(
      <VitrinePreview language="fr" profile={PROFILE} level="PUBLIC" onLevel={noop} view={localVitrineView({ level: 'PUBLIC', targetId: 'owner-1' })} />,
    );
    expect(tabsOf(host).length).toBe(6);
    for (const tab of tabsOf(host)) expect(text(tab)).not.toMatch(/\d/u);
    expect(host.querySelector('[data-vitrine-count]')).toBeNull();
  });
});

describe('« ce que chaque cercle ajoute » (#19169)', () => {
  test('chaque cran ne nomme que ce qu’il ouvre de plus que le précédent, et le cran regardé est marqué', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, LINKS);
    const host = await mountSheet();
    await mounter.click(tabByLabel(host, 'Ami') as HTMLElement);

    const friend = host.querySelector('[data-vitrine-step="FRIEND"]');
    const added = vitrineAddsBetween('ACQUAINTANCE', 'FRIEND');
    expect(added.length).toBeGreaterThan(0);
    for (const row of added) expect(text(friend)).toContain(translate('fr', row.labelKey));
    for (const row of vitrinePreviewOf(localVitrineView({ level: 'PUBLIC', targetId: 'owner-1' })).opened) expect(text(friend)).not.toContain(translate('fr', row.labelKey));
    expect(friend?.getAttribute('aria-current')).toBe('step');
    expect(host.querySelectorAll('[data-vitrine-step]').length).toBe(6);
    expect(text(friend?.querySelector('[data-vitrine-count]'))).toBe('2');
  });
});

describe('le contour équipé, transmis à la feuille (#19169)', () => {
  test('l’avatar de l’aperçu porte le ring du décor servi sur le profil', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, LINKS);
    const host = await mountSheet();

    expect(host.querySelector('[data-avatar-ring="filet"]')).not.toBeNull();
  });
});
