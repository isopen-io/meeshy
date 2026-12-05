import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { VoiceRight } from '@/lib/api/voice-rights';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { loadVoiceRightsCatalog } from '@/lib/i18n-voice-rights-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { VoiceSectionView, type VoiceRightsView } from './settings-voice';

/**
 * RÉGLAGES › VOIX (#16419) — trois bascules (transcrire, traduire en audio,
 * cloner), chacune nommée par sa clé `data-setting` : c'est elle que la note
 * d'un vocal vise pour mettre la rangée en évidence (`?reglage=`).
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadVoiceRightsCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(unmountAll);

function section(view: VoiceRightsView, disabled = false) {
  const toggled: Array<readonly [VoiceRight, boolean]> = [];
  const retries: string[] = [];
  const element = (
    <VoiceSectionView language="fr" view={view} disabled={disabled} onToggle={(right, granted) => toggled.push([right, granted])} onRetry={() => retries.push('retry')} />
  );
  return { element, toggled, retries };
}

const switchOf = (host: HTMLElement, key: string) => host.querySelector<HTMLButtonElement>(`[data-setting="${key}"]`);

describe('Réglages › Voix', () => {
  test('trois bascules nommées, dans l’ordre de la chaîne, chacune à l’état servi', async () => {
    const host = await mount(section({ kind: 'ready', granted: ['data-processing', 'voice-data'] }).element);
    expect(host.querySelector('h2')).toBeNull();
    expect(host.querySelector('section')?.getAttribute('aria-label')).toBe('Voix');
    const switches = [...host.querySelectorAll<HTMLButtonElement>('[role="switch"]')];
    expect(switches.map((s) => [s.getAttribute('data-setting'), s.getAttribute('aria-label'), s.getAttribute('aria-checked')])).toEqual([
      ['voice-transcription', 'Transcrire mes vocaux', 'true'],
      ['voice-translation', 'Traduire mes vocaux en audio', 'false'],
      ['voice-cloning', 'Garder ma voix dans les traductions', 'false'],
    ]);
  });

  test('un clonage accordé sans profil vocal reste fermé : le droit suit toute sa lignée', async () => {
    const host = await mount(section({ kind: 'ready', granted: ['data-processing', 'voice-data', 'voice-cloning'] }).element);
    expect(switchOf(host, 'voice-cloning')?.getAttribute('aria-checked')).toBe('false');
  });

  test('basculer remet le droit et sa nouvelle valeur à l’écran', async () => {
    const { element, toggled } = section({ kind: 'ready', granted: ['data-processing', 'voice-data'] });
    const host = await mount(element);
    const translation = switchOf(host, 'voice-translation');
    const transcription = switchOf(host, 'voice-transcription');
    if (translation !== null) await click(translation);
    if (transcription !== null) await click(transcription);
    expect(toggled).toEqual([
      ['voice-translation', true],
      ['voice-transcription', false],
    ]);
  });

  test('hors ligne, les bascules sont désactivées', async () => {
    const host = await mount(section({ kind: 'ready', granted: [] }, true).element);
    expect([...host.querySelectorAll<HTMLButtonElement>('[role="switch"]')].every((s) => s.disabled)).toBe(true);
  });

  test('une lecture en échec se dit et se relance ; en cours, aucune bascule devinée', async () => {
    const failed = section({ kind: 'error' });
    const host = await mount(failed.element);
    expect(host.querySelector('[role="switch"]')).toBeNull();
    const retry = host.querySelector<HTMLButtonElement>('[data-voice-retry]');
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    try {
      if (retry !== null) await click(retry);
    } finally {
      installHapticsDriver(null);
    }
    expect(failed.retries).toEqual(['retry']);
    expect(cues).toEqual(['light']);
    const loading = await mount(section({ kind: 'loading' }).element);
    expect(loading.querySelector('[role="switch"]')).toBeNull();
    expect(loading.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(loading.querySelectorAll('[aria-busy="true"] [data-kit-skeleton]')).toHaveLength(3);
    expect(loading.querySelector('[aria-busy="true"] .sr-only')?.textContent).not.toBe('');
  });
});
