import { describe, expect, test } from 'bun:test';

import { adminIdentityFixture } from '@/test-support/admin-assertions';
import { setupAdminKitTests } from '@/test-support/admin-harness';

import { AdminChartCard } from './charts/chart-card';
import { AdminEntityChip } from './entity-chip';
import { AdminInlineField } from './inline-field';
import { AdminPager } from './pager';
import { AdminSortControl } from './sort-control';
import { AdminSummaryCard } from './summary-card';
import { SortableTh } from './table-cells';
import { AdminTabs } from './tabs';
import { AdminDeniedScreen } from './states';

/**
 * **CHAQUE GESTE DU KIT RÉPOND À L'APPUI** (#21522) — 44 px, un nom accessible, le focus du kit
 * (`focus-visible`, contour de la marque), et une marque d'appui reconnue par le cliquet
 * (`btn-press`, `btn-press-fade`, ou `AdminButton`, qui la porte).
 */
const { mount } = setupAdminKitTests();

const respondsToPress = (element: HTMLElement | null) => {
  expect(element).not.toBeNull();
  expect(element?.className ?? '').toMatch(/(^|\s)btn-press(-fade)?(\s|$)/);
  expect(element?.className ?? '').toContain('focus-visible:outline-2');
  expect(element?.style.outlineColor).toBe('var(--color-ios-brand)');
  expect(element?.style.minHeight).toBe('44px');
};

describe('les gestes du kit d’administration répondent à l’appui', () => {
  test('Précédents et Suivants du pager', async () => {
    const host = await mount(<AdminPager language="fr" offset={20} limit={20} count={20} total={57} hasMore pageSizes={[20, 50]} onPage={() => undefined} />);
    respondsToPress(host.querySelector<HTMLElement>('[data-admin-list-prev]'));
    respondsToPress(host.querySelector<HTMLElement>('[data-admin-list-next]'));
  });

  test('l’inversion de l’ordre du tri', async () => {
    const host = await mount(
      <AdminSortControl language="fr" options={[{ value: 'createdAt', label: 'Inscription' }]} sort="createdAt" order="desc" onSort={() => undefined} />,
    );
    respondsToPress(host.querySelector<HTMLElement>('[data-admin-sort-direction]'));
  });

  test('l’en-tête triable d’un tableau', async () => {
    const host = await mount(
      <table>
        <thead>
          <tr>
            <SortableTh language="fr" label="Inscription" column="createdAt" sort="createdAt" order="desc" onSort={() => undefined} />
          </tr>
        </thead>
      </table>,
    );
    respondsToPress(host.querySelector<HTMLElement>('[data-admin-sort="createdAt"]'));
  });

  test('un onglet', async () => {
    const host = await mount(
      <AdminTabs
        label="Sections"
        tabs={[
          { id: 'a', label: 'Profil' },
          { id: 'b', label: 'Sécurité' },
        ]}
        active="a"
        onChange={() => undefined}
      />,
    );
    respondsToPress(host.querySelector<HTMLElement>('[data-admin-tab="b"]'));
  });

  test('« Ouvrir » d’une carte de synthèse', async () => {
    const host = await mount(<AdminSummaryCard language="fr" id="platform" title="Plateforme" values={[{ label: 'Comptes', value: '3' }]} onOpen={() => undefined} />);
    respondsToPress(host.querySelector<HTMLElement>('[data-admin-summary-open]'));
  });

  test('la valeur d’un champ modifiable sur place', async () => {
    const host = await mount(<AdminInlineField id="bio" language="fr" label="Bio" value="Bonjour" onCommit={() => undefined} />);
    respondsToPress(host.querySelector<HTMLElement>('[data-admin-inline-view="bio"]'));
  });

  test('la puce d’une entité, lien vers sa fiche', async () => {
    const host = await mount(
      <AdminEntityChip language="fr" entity={{ kind: 'user', id: '64f1c2a9e8b7d6c5b4a39281', label: 'Awa Diop' }} />,
      adminIdentityFixture({ role: 'BIGBOSS' }),
    );
    respondsToPress(host.querySelector<HTMLElement>('a[aria-label]'));
  });

  test('« Voir les données » d’un graphique', async () => {
    const table = { caption: 'Messages', columns: ['Libellé', 'Valeur'], rows: [['mar.', '12']] };
    const host = await mount(
      <AdminChartCard language="fr" id="volume" title="Volume" summary="s" table={table} height={100} empty={false}>
        <svg aria-hidden="true" />
      </AdminChartCard>,
    );
    respondsToPress(host.querySelector<HTMLElement>('[data-admin-action="chart-table"]'));
  });

  test('le retour de l’écran refusé', async () => {
    const host = await mount(<AdminDeniedScreen language="fr" />);
    respondsToPress(host.querySelector<HTMLElement>('[data-admin-denied-screen] a'));
  });
});
