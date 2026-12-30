import { describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { AUDIO_TRACK_MIN_WIDTH, audioPresentationOf } from '@/lib/view/audio-kind-presentation';
import { createMediaCoordinator } from '@/lib/view/media-coordinator';
import { kitMount } from '@/test-support/kit-mount';

import { CompactAudioPlayer } from './compact-audio-player';

const { mount, act } = kitMount();

const stub = (audio: HTMLAudioElement): { plays: number; pauses: number } => {
  const calls = { plays: 0, pauses: 0 };
  audio.play = () => {
    calls.plays += 1;
    Object.defineProperty(audio, 'paused', { value: false, configurable: true });
    audio.dispatchEvent(new Event('play'));
    return Promise.resolve();
  };
  audio.pause = () => {
    calls.pauses += 1;
    Object.defineProperty(audio, 'paused', { value: true, configurable: true });
    audio.dispatchEvent(new Event('pause'));
  };
  return calls;
};

const player = async (extra: Partial<Parameters<typeof CompactAudioPlayer>[0]> = {}) => {
  await loadInterfaceCatalog('fr');
  const container = mount(<CompactAudioPlayer src="https://cdn.meeshy.me/s.m4a" label="Son du commentaire" waveId="piece-1" language="fr" coordinator={createMediaCoordinator()} {...extra} />);
  const audio = container.querySelector('audio') as HTMLAudioElement;
  return { container, audio, calls: stub(audio) };
};

describe('CompactAudioPlayer — le lecteur des sons hors conversation (#21529)', () => {
  test('aucun chrome natif : un groupe nommé, l’anneau autour de lecture, l’onde curseur et son compteur à contour', async () => {
    const { container, audio } = await player({ durationSeconds: 75 });
    expect(audio.hasAttribute('controls')).toBe(false);
    expect(audio.getAttribute('preload')).toBe('none');
    expect(container.querySelector('[data-compact-audio]')?.getAttribute('role')).toBe('group');
    expect(container.querySelector('[data-compact-audio]')?.getAttribute('aria-label')).toBe('Son du commentaire');
    expect(container.querySelector('[data-kit-play-ring] [role="progressbar"]')).not.toBeNull();
    const wave = container.querySelector('[data-compact-audio-wave]');
    expect(wave?.getAttribute('role')).toBe('slider');
    expect(wave?.getAttribute('aria-valuetext')).toBe('0:00 / 1:15');
    expect(wave?.querySelector('.kit-wave-counter')?.textContent).toBe('1:15');
    expect(container.querySelector('[data-kit-play-ring-percent]')?.tagName).toBe('SPAN');
  });

  test('sur un fond média, l’hôte choisit la surface à l’encre : le glyphe ne se perd pas dans un disque de sa couleur', async () => {
    const { container } = await player({ tint: 'var(--ios-on-media)', surface: 'ink' });
    expect(container.querySelector('[data-kit-play-ring-toggle]')?.getAttribute('data-surface')).toBe('ink');
  });

  test('le bouton lit puis met en pause, et dit son état', async () => {
    const { container, calls } = await player();
    const toggle = (): HTMLButtonElement => container.querySelector('[data-kit-play-ring-toggle]') as HTMLButtonElement;
    expect(toggle().getAttribute('aria-label')).toBe('Lire l’audio');
    await act(async () => {
      toggle().click();
      await Promise.resolve();
    });
    expect(calls.plays).toBe(1);
    expect(toggle().getAttribute('aria-label')).toBe('Mettre en pause');
    await act(async () => {
      toggle().click();
    });
    expect(calls.pauses).toBe(1);
    expect(toggle().getAttribute('aria-label')).toBe('Lire l’audio');
  });

  test('le clavier parcourt l’onde, et la valeur dite suit', async () => {
    const { container, audio } = await player();
    Object.defineProperty(audio, 'duration', { value: 40, configurable: true });
    await act(async () => {
      audio.dispatchEvent(new Event('durationchange'));
    });
    const wave = container.querySelector('[data-compact-audio-wave]') as HTMLElement;
    await act(async () => {
      wave.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      audio.dispatchEvent(new Event('timeupdate'));
    });
    expect(audio.currentTime).toBeGreaterThan(0);
    expect(wave.getAttribute('aria-valuenow')).toBe(String(Math.round(audio.currentTime)));
  });

  test('un fichier son au repos s’ouvre par son titre ; en lecture, par son pourcentage — une seule porte (#25404)', async () => {
    const opened: number[] = [];
    const { container } = await player({ onExpand: () => opened.push(1), presentation: audioPresentationOf({ audioKind: 'file', originalName: 'cours.mp3' }) });
    const percent = () => container.querySelector('[data-kit-play-ring-percent]')?.tagName;
    const title = container.querySelector<HTMLButtonElement>('button[data-voice-kind="file"]')!;
    expect(percent()).toBe('SPAN');
    act(() => title.click());
    expect(opened).toEqual([1]);
    await act(async () => {
      (container.querySelector('[data-kit-play-ring-toggle]') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    expect(percent()).toBe('BUTTON');
    expect(container.querySelector('button[data-voice-kind="file"]')).toBeNull();
  });

  test('avec un plein écran, le pourcentage est le bouton qui l’ouvre ; la vitesse avance d’un palier', async () => {
    const opened: number[] = [];
    const { container, audio } = await player({ onExpand: () => opened.push(1) });
    const percent = container.querySelector('[data-kit-play-ring-percent]') as HTMLButtonElement;
    expect(percent.tagName).toBe('BUTTON');
    act(() => percent.click());
    expect(opened).toEqual([1]);
    expect(container.querySelector('[data-audio-speed]')).toBeNull();
    expect(container.querySelector('[data-speed-slot]')?.getAttribute('data-speed-slot')).toBe('resting');
    await act(async () => {
      (container.querySelector('[data-kit-play-ring-toggle]') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    const speed = container.querySelector('[data-audio-speed]') as HTMLButtonElement;
    expect(container.querySelector('[data-speed-slot]')?.getAttribute('data-speed-slot')).toBe('shown');
    await act(async () => {
      speed.click();
      audio.dispatchEvent(new Event('ratechange'));
    });
    expect(audio.playbackRate).toBeGreaterThan(1);
    expect(container.querySelector('[data-audio-speed]')?.getAttribute('aria-label')).toContain(String(audio.playbackRate).replace('.', ','));
  });

  test('ouvrir le plein écran met en pause et confie la seconde écoutée', async () => {
    const { takeVideoHandoff } = await import('@/lib/view/video-handoff');
    const opened: number[] = [];
    const { container, audio, calls } = await player({ onExpand: () => opened.push(1), handOffId: 'piece-1' });
    await act(async () => {
      (container.querySelector('[data-kit-play-ring-toggle]') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    audio.currentTime = 12;
    act(() => (container.querySelector('[data-kit-play-ring-percent]') as HTMLButtonElement).click());
    expect(calls.pauses).toBe(1);
    expect(opened).toEqual([1]);
    expect(takeVideoHandoff('piece-1')).toBe(12_000);
  });

  test('sans vitesse demandée, aucune pastille ; l’attente se dit sur l’anneau', async () => {
    const { container, audio } = await player({ showsSpeed: false });
    expect(container.querySelector('[data-audio-speed]')).toBeNull();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-kit-play-ring-toggle]')?.click();
      await Promise.resolve();
      audio.dispatchEvent(new Event('waiting'));
    });
    expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-busy')).toBe('true');
  });

  test('posé sur un fond sombre, l’hôte donne la couleur du contour du compteur', async () => {
    const { container } = await player({ tint: 'var(--ios-on-media)', counterStroke: 'var(--color-media-backdrop)' });
    expect((container.querySelector('[data-kit-wave-counter]') as HTMLElement).style.getPropertyValue('--kit-wave-counter-stroke')).toBe('var(--color-media-backdrop)');
  });
  test('un fichier qui ne se lit pas : le bouton le dit et propose de réessayer, puis recharge avant de relire (#21529)', async () => {
    const { container, audio, calls } = await player();
    const toggle = (): HTMLButtonElement => container.querySelector('[data-kit-play-ring-toggle]') as HTMLButtonElement;
    const ring = (): HTMLElement => container.querySelector('[data-kit-play-ring]') as HTMLElement;
    await act(async () => {
      audio.dispatchEvent(new Event('error'));
    });
    expect(ring().getAttribute('data-phase')).toBe('failed');
    expect(toggle().getAttribute('aria-label')).toBe('Lecture impossible — Réessayer');
    expect(container.querySelector('[data-kit-play-ring-glyph]')?.getAttribute('data-kit-play-ring-glyph')).toBe('retry');
    const loads: number[] = [];
    audio.load = () => {
      loads.push(calls.plays);
      audio.dispatchEvent(new Event('loadstart'));
    };
    await act(async () => {
      toggle().click();
      await Promise.resolve();
    });
    expect(loads).toEqual([0]);
    expect(calls.plays).toBe(1);
    expect(ring().hasAttribute('data-phase')).toBe(false);
  });

  test('une lecture refusée par le fichier, pas par le navigateur, passe en échec ; une interruption, non (#21529)', async () => {
    const { container, audio } = await player();
    const toggle = (): HTMLButtonElement => container.querySelector('[data-kit-play-ring-toggle]') as HTMLButtonElement;
    const ring = (): HTMLElement => container.querySelector('[data-kit-play-ring]') as HTMLElement;
    const reject = (name: string) => {
      audio.play = () => Promise.reject(Object.assign(new Error(name), { name }));
    };
    for (const name of ['AbortError', 'NotAllowedError']) {
      reject(name);
      await act(async () => {
        toggle().click();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(ring().hasAttribute('data-phase')).toBe(false);
    }
    reject('NotSupportedError');
    await act(async () => {
      toggle().click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(ring().getAttribute('data-phase')).toBe('failed');
  });
});

describe('CompactAudioPlayer — la forme suit le type de son (#21693)', () => {
  test('sans nature, l’onde coloriée et son compteur à contour restent', async () => {
    const { container } = await player({ durationSeconds: 75 });
    expect(container.querySelector('[data-compact-audio-wave] .kit-wave-counter')).not.toBeNull();
    expect(container.querySelector('[data-audio-capsule]')).toBeNull();
  });

  test('un son envoyé se lit en capsule dans le curseur, avec un seul temps, qui diminue, et la vitesse visible', async () => {
    const { container } = await player({ durationSeconds: 75, presentation: audioPresentationOf({ audioKind: 'file', originalName: 'cours.mp3' }) });
    expect(container.querySelector('[data-compact-audio-wave] [data-audio-capsule]')).not.toBeNull();
    expect(container.querySelector('.kit-wave-counter')).toBeNull();
    expect(container.querySelector('[data-audio-remaining]')?.textContent).toBe('1:15');
    expect(container.querySelector('[data-speed-slot]')?.getAttribute('data-speed-slot')).toBe('shown');
  });

  test('un talkie se lit en spectre dans le curseur', async () => {
    const { container } = await player({ durationSeconds: 75, presentation: audioPresentationOf({ audioKind: 'talkie' }) });
    expect(container.querySelector('[data-compact-audio-wave] canvas[data-compact-audio-spectrum]')).not.toBeNull();
    expect(container.querySelector('[data-compact-audio-wave] .kit-wave-counter')).not.toBeNull();
  });

  test('un son envoyé porte son titre et son nom au-dessus de la rangée', async () => {
    const { container } = await player({ label: 'cours.mp3', presentation: audioPresentationOf({ audioKind: 'file', originalName: 'cours.mp3' }) });
    expect(container.querySelector('[data-compact-audio] [data-voice-kind="file"] [data-voice-filename]')?.textContent).toContain('cours.mp3');
  });

  test('un talkie porte son en-tête ; sans nature, aucun titre', async () => {
    const talkie = await player({ presentation: audioPresentationOf({ audioKind: 'talkie' }) });
    expect(talkie.container.querySelector('[data-voice-kind="talkie"]')).not.toBeNull();
    const bare = await player();
    expect(bare.container.querySelector('[data-voice-kind]')).toBeNull();
  });

  test('l’enveloppe reste le groupe nommé qui porte la rangée', async () => {
    const { container } = await player({ presentation: audioPresentationOf({ audioKind: 'file', originalName: 'cours.mp3' }) });
    const group = container.querySelector('[data-compact-audio]');
    expect(group?.getAttribute('role')).toBe('group');
    expect(group?.querySelector('[data-compact-audio-wave]')).not.toBeNull();
  });

  test('en lecture mais en tampon, le spectre reste posé ; il s’anime dès que le son arrive', async () => {
    const { container, audio } = await player({ durationSeconds: 75, presentation: audioPresentationOf({ audioKind: 'talkie' }) });
    const state = (): string | null | undefined => container.querySelector('[data-compact-audio-spectrum]')?.getAttribute('data-spectrum');
    await act(async () => {
      audio.play();
      audio.dispatchEvent(new Event('waiting'));
    });
    expect(state()).toBe('rest');
    await act(async () => {
      audio.dispatchEvent(new Event('playing'));
    });
    expect(state()).toBe('live');
  });

  test('sur le spectre, le temps se pose après les barres, dans le flux ; sur l’onde, il reste au centre', async () => {
    const talkie = await player({ presentation: audioPresentationOf({ audioKind: 'talkie' }) });
    const counter = talkie.container.querySelector('[data-compact-audio-wave] [data-kit-wave-counter]');
    expect(counter?.getAttribute('data-counter-place')).toBe('inline');
    expect(counter?.previousElementSibling?.matches('canvas[data-compact-audio-spectrum]')).toBe(true);
    const bare = await player();
    expect(bare.container.querySelector('[data-kit-wave-counter]')?.getAttribute('data-counter-place')).toBe('center');
  });

  test('la capsule et le spectre gardent une largeur propre, même à côté d’un nom court ; l’onde n’en a pas besoin', async () => {
    const minWidth = async (extra: Partial<Parameters<typeof CompactAudioPlayer>[0]>): Promise<string> => ((await player(extra)).container.querySelector('[data-compact-audio-wave]') as HTMLElement).style.minWidth;
    expect(await minWidth({ label: 'a.mp3', presentation: audioPresentationOf({ audioKind: 'file', originalName: 'a.mp3' }) })).toBe(AUDIO_TRACK_MIN_WIDTH);
    expect(await minWidth({ presentation: audioPresentationOf({ audioKind: 'talkie' }) })).toBe(AUDIO_TRACK_MIN_WIDTH);
    expect(await minWidth({})).toBe('');
  });
});
