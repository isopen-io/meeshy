import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { installHapticsDriver } from '@/lib/view/haptics';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CodeEntry } from './kernel-code-entry';
import { KernelTextProvider } from './kernel-parts';

const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

async function pad() {
  const sent: string[] = [];
  const host = await mounter.mount(
    <KernelTextProvider value={kernelTextOf('fr')}>
      <CodeEntry kind="digits" label="Code" onSubmit={(code) => void sent.push(code)} />
    </KernelTextProvider>,
  );
  const key = (digit: string): HTMLElement => {
    const found = host.querySelector<HTMLElement>(`[data-kernel-key="${digit}"]`);
    if (found === null) throw new Error(`pas de touche ${digit}`);
    return found;
  };
  const down = (digit: string): void => void key(digit).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
  const click = (digit: string, detail: number): void => void key(digit).dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
  const dots = (): string | undefined => host.querySelector<HTMLElement>('[data-kernel-dots]')?.dataset.kernelDots;
  const up = (digit: string): void => void key(digit).dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
  return { sent, down, up, click, dots };
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('le pavé suit une frappe rapide (#26929)', () => {
  test('un chiffre compte quand le doigt se pose, et le clic qui suit ne le compte pas deux fois', async () => {
    const p = await pad();
    await act(async () => p.down('7'));
    expect(p.dots()).toBe('1');
    await act(async () => p.click('7', 1));
    expect(p.dots()).toBe('1');
  });

  test('« Effacer » enlève un chiffre ; gardé enfoncé, il enlève tout (#26950)', async () => {
    const p = await pad();
    await act(async () => ['1', '2', '3', '4'].forEach(p.down));
    await act(async () => {
      p.down('delete');
      p.up('delete');
      p.click('delete', 1);
      await pause(600);
    });
    expect(p.dots()).toBe('3');
    await act(async () => {
      p.down('delete');
      await pause(600);
    });
    expect(p.dots()).toBe('0');
    await act(async () => p.click('delete', 1));
    expect(p.dots()).toBe('0');
  });

  test('un lecteur d’écran, qui n’envoie que le clic, compte toujours', async () => {
    const p = await pad();
    await act(async () => p.click('7', 0));
    expect(p.dots()).toBe('1');
  });

  test('six doigts posés dans la même image donnent le code entier, sans rien perdre, et chacun vibre', async () => {
    const felt: string[] = [];
    installHapticsDriver({ cue: (name) => felt.push(name) > 0, pattern: () => true });
    try {
      const p = await pad();
      await act(async () => {
        for (const digit of '284917') p.down(digit);
        p.down('5');
      });
      await act(() => pause(150));
      expect(p.sent).toEqual(['284917']);
      expect(felt).toEqual(Array.from({ length: 6 }, () => 'light'));
    } finally {
      installHapticsDriver(null);
    }
  });
});
