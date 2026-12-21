import { act } from 'react';
import { describe, expect, test } from 'bun:test';

import { flush, harness, mount, publishButton, registerStudioBench, typeText } from '@/test-support/story-studio-bench';
import { isolateInterfaceLanguage } from '@/test-support/interface-language-isolation';

isolateInterfaceLanguage();
registerStudioBench();

const click = (element: Element | null) => {
  if (element === null) throw new Error('élément absent');
  act(() => (element as HTMLElement).click());
};

const classes = (element: Element | null): readonly string[] => (element?.getAttribute('class') ?? '').split(/\s+/);

const AWAITING = 'En attente du réseau…';

async function armedOffline() {
  Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
  const el = mount(harness({}).deps);
  typeText(el, 'Écrit dans le métro');
  click(el.querySelector('[data-story-option="edit:exit"]'));
  click(publishButton(el));
  await flush(() => el.querySelector('[data-studio-cancel-send]') !== null);
  return el;
}

const audienceWord = (el: ParentNode) => {
  const chip = el.querySelector('[data-story-audience]');
  const id = chip?.getAttribute('aria-describedby') ?? '';
  return chip?.querySelector(`[id="${id}"]`) ?? null;
};

const liveStatus = (el: ParentNode) => [...el.querySelectorAll('[role="status"]')].map((node) => node.textContent ?? '').join('|');

describe('armée hors ligne, Publier dit son état en entier', () => {
  test('la puce d’audience se réduit à son icône, et Publier porte « En attente du réseau… » sans coupure', async () => {
    const el = await armedOffline();
    expect(publishButton(el)?.textContent).toBe(AWAITING);
    expect(publishButton(el)?.querySelector('.truncate')).toBeNull();
    expect(classes(el.querySelector('[data-publish-split]'))).toContain('shrink-0');
    expect(classes(audienceWord(el))).toContain('hidden');
    expect(classes(audienceWord(el))).not.toContain('min-[360px]:block');
    expect(el.querySelector('[data-story-audience]')?.getAttribute('aria-label')).not.toBe('');
  });

  test('au repos, la puce garde son mot', () => {
    const el = mount(harness({}).deps);
    expect(classes(audienceWord(el))).toContain('min-[360px]:block');
  });
});

describe('armer ou envoyer s’annonce au lecteur d’écran', () => {
  test('un statut lit « En attente du réseau… », et se tait après l’annulation', async () => {
    const el = await armedOffline();
    expect(liveStatus(el)).toContain(AWAITING);
    click(el.querySelector('[data-studio-cancel-send]'));
    await flush(() => el.querySelector('[data-studio-cancel-send]') === null);
    expect(liveStatus(el)).not.toContain(AWAITING);
  });
});

describe('le retrait de l’envoi paraît en rebondissant', () => {
  test('armer hors ligne pose le rebond sur « Annuler l’envoi »', async () => {
    const el = await armedOffline();
    expect(classes(el.querySelector('[data-studio-cancel-send]'))).toContain('studio-rebound');
  });
});
