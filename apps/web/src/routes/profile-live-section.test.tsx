import { afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { BATTERY_STATES_QUERY_KEY } from '@/lib/battery/battery-live';
import { loadBatteryCatalog } from '@/lib/i18n-battery-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadPhoneReachabilityCatalog } from '@/lib/i18n-phone-reachability-catalog';
import { PHONE_REACHABILITY_STATES_QUERY_KEY } from '@/lib/phone-reachability/phone-reachability-live';
import { kitMount } from '@/test-support/kit-mount';

import { ProfileLiveSection } from './profile-live-section';

const { mount, act } = kitMount();

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadBatteryCatalog('fr'), loadPhoneReachabilityCatalog('fr')]);
});

afterEach(() => appQueryClient.clear());

const at = () => new Date().toISOString();

const holdBattery = () =>
  appQueryClient.setQueryData(BATTERY_STATES_QUERY_KEY, { leo: { userId: 'leo', phase: 'low', level: 14, charging: false, lowPower: false, measuredAt: at(), receivedAt: Date.now() } });

describe('« En direct » ne peint que ce que la passerelle a servi (#19337)', () => {
  test('rien de servi : aucune section, aucun « joignable » supposé', () => {
    expect(mount(<ProfileLiveSection language="fr" userId="leo" />).innerHTML).toBe('');
  });

  test('l’état d’une autre personne ne se lit pas ici', () => {
    holdBattery();
    expect(mount(<ProfileLiveSection language="fr" userId="ada" />).innerHTML).toBe('');
  });

  test('sa batterie servie : une jauge à son niveau', () => {
    holdBattery();
    const root = mount(<ProfileLiveSection language="fr" userId="leo" />);
    expect(root.textContent).toContain('En direct');
    expect(root.querySelector('[aria-valuenow]')?.getAttribute('aria-valuenow')).toBe('14');
    expect(root.querySelector('[data-vitrine-live-phone]')).toBeNull();
  });

  test('au repos la jauge ne montre que le niveau : l’état et l’âge du relevé attendent derrière le (i), déjà lus', () => {
    holdBattery();
    const root = mount(<ProfileLiveSection language="fr" userId="leo" />);
    const info = root.querySelector<HTMLButtonElement>('[data-vitrine-live-battery] button[aria-controls]');
    const note = () => root.querySelector(`[id="${info?.getAttribute('aria-controls')}"]`);
    expect(root.querySelector('[data-kit-meter-title]')).toBeNull();
    expect(root.querySelector('[role="progressbar"]')?.getAttribute('aria-label')).toBe('Batterie faible');
    expect(info?.getAttribute('aria-label')).toBe('Batterie faible');
    expect(note()?.classList.contains('sr-only')).toBe(true);
    expect(note()?.textContent).toContain('Relevé');
    act(() => info?.click());
    expect(note()?.classList.contains('sr-only')).toBe(false);
  });

  test('son téléphone injoignable servi se dit', () => {
    appQueryClient.setQueryData(PHONE_REACHABILITY_STATES_QUERY_KEY, { leo: { userId: 'leo', cause: 'unknown', unreachableSince: at(), receivedAt: Date.now() } });
    const root = mount(<ProfileLiveSection language="fr" userId="leo" />);
    expect(root.querySelector('[data-vitrine-live-phone]')?.textContent).toContain('injoignable');
    expect(root.querySelector('[data-vitrine-live-battery]')).toBeNull();
  });
});
