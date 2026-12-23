import { describe, expect, test } from 'bun:test';

import { kitMount } from '@/test-support/kit-mount';
import { StudioRetouchDoneRow } from '@/routes/story-compose-footer';

const { mount, act } = kitMount();

const done = (container: HTMLElement): HTMLButtonElement => {
  const found = container.querySelector<HTMLButtonElement>('[data-story-retouch-done]');
  if (found === null) throw new Error('« Terminé » absent');
  return found;
};

/**
 * **« TERMINÉ » D'UNE RETOUCHE EST LE BOUTON DU KIT** (#25792) — miroir de
 * `ComposerSceneCameraBar.doneButton` : capsule pleine de la marque, ✓ et
 * libellé, 44 de cible, appui qui s'enfonce. Pendant le rendu, il attend.
 */
describe('« Terminé » de la retouche', () => {
  test('est une capsule pleine du kit, 44 de haut, avec le ✓ d’iOS', () => {
    const container = mount(<StudioRetouchDoneRow lang="fr" shown failed={false} finishing={false} onDone={() => undefined} />);
    const button = done(container);
    expect(button.hasAttribute('data-kit-button')).toBe(true);
    expect(button.getAttribute('data-kind')).toBe('primary');
    expect(button.getAttribute('data-size')).toBe('44');
    expect(button.querySelector('.kit-button__glyph svg')).not.toBeNull();
    expect(button.textContent).toBe('Terminé');
  });

  test('un toucher rend la retouche', () => {
    const calls: string[] = [];
    const container = mount(<StudioRetouchDoneRow lang="fr" shown failed={false} finishing={false} onDone={() => calls.push('done')} />);
    act(() => done(container).click());
    expect(calls).toEqual(['done']);
  });

  test('pendant le rendu, il attend : occupé, et un second toucher ne remet rien', () => {
    const calls: string[] = [];
    const container = mount(<StudioRetouchDoneRow lang="fr" shown failed={false} finishing onDone={() => calls.push('done')} />);
    const button = done(container);
    expect(button.getAttribute('aria-busy')).toBe('true');
    act(() => button.click());
    expect(calls).toEqual([]);
  });
});
