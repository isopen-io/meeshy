import { describe, expect, test } from 'bun:test';

import { setupAdminKitTests } from '@/test-support/admin-harness';

import { AdminInlineField } from './inline-field';
import { AdminPager } from './pager';
import { AdminSortControl } from './sort-control';
import { AdminSummaryCard } from './summary-card';
import { SortableTh } from './table-cells';
import { AdminTabs } from './tabs';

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
});
