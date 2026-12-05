import { describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { kitMount } from '@/test-support/kit-mount';

import { AudioSpeedPill } from './audio-speed-pill';
import { AudioSpeedSlot } from './audio-speed-slot';

const { mount, render, act } = kitMount();

describe('AudioSpeedSlot — la vitesse arrive sans pousser l’onde (#21529)', () => {
  test('au repos la place est gardée, vide et hors tabulation ; à l’écoute la pastille y entre', async () => {
    await loadInterfaceCatalog('fr');
    const container = mount(<AudioSpeedSlot shown={false} height={44} rate={1} onRate={() => undefined} language="fr" />);
    const resting = container.querySelector('[data-speed-slot]') as HTMLElement;
    expect(resting.getAttribute('data-speed-slot')).toBe('resting');
    expect(resting.className).toContain('audio-speed-slot');
    expect(resting.querySelector('button')).toBeNull();
    render(<AudioSpeedSlot shown height={44} rate={1} onRate={() => undefined} language="fr" />);
    const shown = container.querySelector('[data-speed-slot]') as HTMLElement;
    expect(shown).toBe(resting);
    expect(shown.getAttribute('data-speed-slot')).toBe('shown');
    expect(shown.querySelector('button[data-audio-speed="1"]')).not.toBeNull();
  });

  test('la pastille parcourt les paliers de son hôte et se nomme avec ses mots', async () => {
    await loadInterfaceCatalog('fr');
    const asked: number[] = [];
    const container = mount(<AudioSpeedPill rate={1.5} onRate={(rate) => asked.push(rate)} language="fr" speeds={[1, 1.5, 2]} speedName="Vitesse de lecture" />);
    const pill = container.querySelector('[data-audio-speed]') as HTMLButtonElement;
    expect(pill.getAttribute('aria-label')).toBe('Vitesse de lecture, 1,5×');
    act(() => pill.click());
    expect(asked).toEqual([2]);
    render(<AudioSpeedPill rate={2} onRate={(rate) => asked.push(rate)} language="fr" speeds={[1, 1.5, 2]} speedName="Vitesse de lecture" />);
    act(() => (container.querySelector('[data-audio-speed]') as HTMLButtonElement).click());
    expect(asked).toEqual([2, 1]);
  });
});
