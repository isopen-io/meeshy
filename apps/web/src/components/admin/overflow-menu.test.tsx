import { describe, expect, test } from 'bun:test';

import { setupAdminKitTests } from '@/test-support/admin-harness';

import { AdminOverflowMenu } from './overflow-menu';

const { mount, mounter } = setupAdminKitTests();

describe('AdminOverflowMenu — le rare et le destructif derrière ⋯', () => {
  test('au repos, un seul bouton ⋯ nommé ; aucune action rare n’est dessinée', async () => {
    const host = await mount(
      <AdminOverflowMenu
        language="fr"
        label="Plus d’actions — Signalement"
        items={[
          { id: 'reject', label: 'Rejeter', onSelect: () => undefined },
          { id: 'delete', label: 'Supprimer', tone: 'danger', onSelect: () => undefined },
        ]}
      />,
    );
    const trigger = host.querySelector<HTMLButtonElement>('[data-admin-overflow]');
    expect(trigger?.getAttribute('aria-label')).toBe('Plus d’actions — Signalement');
    expect(trigger?.getAttribute('aria-haspopup')).toBe('dialog');
    expect(trigger?.style.minHeight).toBe('44px');
    expect(trigger?.style.width).toBe('44px');
    expect(document.querySelector('[data-admin-overflow-item]')).toBeNull();
  });

  test('ouvert, il liste ses actions, le destructif en dernier et en ton danger ; choisir ferme la feuille et agit', async () => {
    const chosen: string[] = [];
    const host = await mount(
      <AdminOverflowMenu
        language="fr"
        label="Plus d’actions"
        items={[
          { id: 'delete', label: 'Supprimer', tone: 'danger', onSelect: () => chosen.push('delete') },
          { id: 'reject', label: 'Rejeter', onSelect: () => chosen.push('reject') },
        ]}
      />,
    );
    await mounter.click(host.querySelector<HTMLButtonElement>('[data-admin-overflow]'));
    const items = [...document.querySelectorAll<HTMLButtonElement>('[data-admin-overflow-item]')];
    expect(items.map((item) => item.getAttribute('data-admin-overflow-item'))).toEqual(['reject', 'delete']);
    expect(items[1]?.style.color).toBe('var(--color-danger)');
    await mounter.click(items[1] ?? null);
    expect(chosen).toEqual(['delete']);
    expect(document.querySelector('[data-admin-overflow-item]')).toBeNull();
  });

  test('sans action, rien n’est dessiné', async () => {
    const host = await mount(<AdminOverflowMenu language="fr" label="Plus d’actions" items={[]} />);
    expect(host.querySelector('[data-admin-overflow]')).toBeNull();
  });
});
