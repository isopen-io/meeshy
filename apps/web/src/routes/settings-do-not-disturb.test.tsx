import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { AppPreferences, PreferencesPatch } from '@/lib/api/app-preferences';
import { fixtureAppPreferences } from '@/lib/api/fixtures-app-preferences';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCircleNotifyCatalog } from '@/lib/i18n-circle-notify-catalog';
import { settingsPanelIn } from '@/lib/settings/panels';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { DoNotDisturbSection } from './settings-do-not-disturb';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadCircleNotifyCatalog('fr'), loadInterfaceCatalog('fr')]);
});
afterEach(() => unmountAll());
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounted = async (over: Partial<AppPreferences>) => {
  const edits: PreferencesPatch[] = [];
  const host = await mount(
    <DoNotDisturbSection language="fr" preferences={{ ...fixtureAppPreferences(), ...over }} disabled={false} onEdit={(patch) => edits.push(patch)} utcOffsetMinutes={() => 120} />,
  );
  return { host, edits };
};

describe('« Ne pas déranger » se règle sur le web comme sur le téléphone', () => {
  test('coupé : un seul interrupteur, et l’allumer joint le décalage horaire', async () => {
    const { host, edits } = await mounted({ dndEnabled: false });
    expect(host.querySelector('[data-dnd-time]')).toBeNull();
    await click(host.querySelector('[data-setting="dndEnabled"]'));
    expect(edits).toEqual([{ dndEnabled: true, dndUtcOffsetMinutes: 120 }]);
  });

  test('allumé : les heures servies se lisent', async () => {
    const { host } = await mounted({ dndEnabled: true, dndStartTime: '23:15', dndEndTime: '07:00' });
    expect([...host.querySelectorAll<HTMLInputElement>('[data-dnd-time]')].map((input) => input.value)).toEqual(['23:15', '07:00']);
  });

  test('aucun jour choisi se dit « Tous les jours », et un jour s’ajoute dans l’ordre de la semaine', async () => {
    const every = await mounted({ dndEnabled: true, dndDays: [] });
    expect(every.host.textContent).toContain('Tous les jours');
    const some = await mounted({ dndEnabled: true, dndDays: ['fri'] });
    const monday = some.host.querySelector<HTMLElement>('[data-dnd-day="mon"]');
    expect(monday?.getAttribute('aria-label')).toBe('lundi');
    await click(monday);
    expect(some.edits).toEqual([{ dndDays: ['mon', 'fri'], dndUtcOffsetMinutes: 120 }]);
  });

  test('retirer un jour choisi l’enlève', async () => {
    const { host, edits } = await mounted({ dndEnabled: true, dndDays: ['mon', 'fri'] });
    await click(host.querySelector('[data-dnd-day="fri"]'));
    expect(edits[0]?.dndDays).toEqual(['mon']);
  });

  test('un serveur qui ne sert pas ces champs ne montre pas la section', async () => {
    const { dndEnabled: _absent, ...older } = fixtureAppPreferences();
    const host = await mount(<DoNotDisturbSection language="fr" preferences={older} disabled={false} onEdit={() => undefined} />);
    expect(host.querySelector('section')).toBeNull();
  });

  test('l’adresse du réglage ouvre le volet Notifications', () => {
    expect(settingsPanelIn('?reglage=dndEnabled')).toBe('notifications');
  });
});
