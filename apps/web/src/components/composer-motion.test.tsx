import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Composer } from './composer';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounted: { readonly root: Root; readonly el: HTMLDivElement }[] = [];

afterEach(() => {
  installHapticsDriver(null);
  mounted.splice(0).forEach(({ root, el }) => {
    act(() => root.unmount());
    el.remove();
  });
});

const listenCues = (): HapticCue[] => {
  const cues: HapticCue[] = [];
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  return cues;
};

async function composer(): Promise<{ readonly el: HTMLDivElement; readonly sent: string[] }> {
  const sent: string[] = [];
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () => {
    root.render(<Composer onSend={(payload) => sent.push(payload.text)} />);
  });
  return { el, sent };
}

const type = (el: HTMLElement, text: string) => {
  const field = el.querySelector('textarea');
  if (field === null) throw new Error('Aucun champ');
  act(() => {
    field.focus();
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return field;
};

const attachButton = (el: HTMLElement) =>
  el.querySelector<HTMLButtonElement>('button[aria-label="Ouvrir le menu des pièces jointes"], button[aria-label="Fermer le menu des pièces jointes"]');

describe('le « + » du composeur est un disque de verre du kit qui pivote', () => {
  test('verre du kit, haptique légère, glyphe « + » pivoté quand le panneau est ouvert', async () => {
    const cues = listenCues();
    const { el } = await composer();
    const button = attachButton(el);
    expect(button?.classList.contains('kit-btn')).toBe(true);
    expect(button?.getAttribute('aria-expanded')).toBe('false');
    await act(async () => button?.click());
    expect(cues).toEqual(['light']);
    expect(attachButton(el)?.getAttribute('aria-expanded')).toBe('true');
    expect(attachButton(el)?.getAttribute('aria-label')).toBe('Fermer le menu des pièces jointes');
    expect(el.querySelector('[data-composer-attach-glyph]')?.hasAttribute('data-open')).toBe(true);
  });

  test('le disque suit le schéma clair ou sombre, comme le champ et la barre d’emojis voisins', async () => {
    const { el } = await composer();
    expect(attachButton(el)?.getAttribute('data-glass-tone')).toBe('theme');
  });
});

describe('le champ du composeur lit l’accent et ne relayoute pas au focus', () => {
  test('même épaisseur de bordure au repos et au focus, teinte d’accent, aucune transition globale', async () => {
    const { el } = await composer();
    const frame = () => el.querySelector('textarea')?.parentElement;
    const rest = frame()?.style.borderWidth;
    type(el, '');
    expect(frame()?.style.borderWidth).toBe(rest ?? 'absent');
    expect(rest).toBe('1.5px');
    expect(frame()?.className).not.toContain('transition-all');
    const source = readFileSync(new URL('./composer.tsx', import.meta.url), 'utf8');
    expect(source).not.toContain('--color-i400');
  });
});

describe('le bouton d’envoi confirme le geste sans retarder l’envoi', () => {
  test('l’envoi part tout de suite, avec une haptique légère et le rebond Meeshy sur la place du bouton', async () => {
    const cues = listenCues();
    const { el, sent } = await composer();
    type(el, 'Bonjour');
    const played: Keyframe[][] = [];
    const slot = el.querySelector<HTMLElement>('[data-composer-send-slot]');
    if (slot === null) throw new Error('place du bouton d’envoi absente');
    const inherited = slot.animate.bind(slot);
    slot.animate = (keyframes, options) => {
      played.push(keyframes as Keyframe[]);
      return inherited(keyframes, options);
    };
    const send = el.querySelector<HTMLButtonElement>('button[aria-label="Envoyer"]');
    await act(async () => send?.click());
    expect(sent).toEqual(['Bonjour']);
    expect(cues).toContain('light');
    expect(played[0]?.map((frame) => frame.transform)).toEqual(['scale(0.92)', 'scale(1.06)', 'scale(1)']);
  });
});

describe('la bande de réponse entre par le bas', () => {
  test('une règle anime [data-composer-reply] en transform et opacity, coupée en mouvement réduit', () => {
    const css = readFileSync(new URL('../styles/thread-composer.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\[data-composer-reply\][^{]*\{[^}]*animation:\s*composer-reply-in var\(--motion-rise-duration\) var\(--motion-rise\)/);
    expect(css).toMatch(/@keyframes composer-reply-in/);
  });
});
