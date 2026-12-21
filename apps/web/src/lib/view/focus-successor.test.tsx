import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { EXIT_ATTRIBUTE } from './exit-presence';
import { useFocusSuccessor } from './focus-successor';

const { mount, unmountAll } = createActMounter();
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const landing = () =>
  [...document.querySelectorAll<HTMLElement>('[data-heading]')].find((heading) => heading.closest('[inert]') === null) ?? null;

function Sections() {
  const watch = useFocusSuccessor(landing);
  return (
    <>
      <section data-section="stays">
        <h3 data-heading tabIndex={-1}>Amis</h3>
      </section>
      <section data-section="leaves">
        <h3 data-heading tabIndex={-1}>Suggestions</h3>
        <ul ref={watch}>
          <li>
            <button type="button" data-last>Écarter</button>
          </li>
        </ul>
      </section>
    </>
  );
}

const observed = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

/**
 * LA DERNIÈRE LIGNE PART AVEC SA SECTION (#25411) — la ligne ne reçoit aucune marque de sortie : c'est la SECTION
 * entière qui devient inerte pendant son repli. Le focus restait sur un bouton inerte (un navigateur le rend à
 * `<body>`) jusqu'à la fin de l'animation : au clavier, on perdait sa place.
 */
describe('useFocusSuccessor', () => {
  test('une section qui sort avec la ligne focalisée rend le focus au repère suivant, dès le début de sa sortie', async () => {
    await mount(<Sections />);
    const button = document.querySelector<HTMLButtonElement>('[data-last]');
    button?.focus();
    await observed();
    const section = document.querySelector('[data-section="leaves"]');
    await act(async () => {
      section?.setAttribute(EXIT_ATTRIBUTE, '');
      section?.setAttribute('inert', '');
    });
    await observed();
    expect(document.activeElement?.closest('[data-section]')?.getAttribute('data-section')).toBe('stays');
  });
});
