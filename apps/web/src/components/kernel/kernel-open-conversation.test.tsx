import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import type { KernelChatsAnswer, KernelChatsPlace } from '@/lib/kernel/kernel-chats-door';
import { createKernelSession } from '@/lib/kernel/kernel-session';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, kernelBench } from '@/test-support/kernel-bench';
import { keepMessage } from '@/test-support/kernel-kept-bench';

import { KernelScreen } from './kernel-screen';

const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

const SAID = 'On se voit au port';
const OPEN = '[data-kernel-action="open-conversation"]';

/** Un message gardé, ouvert dans le Kernel, devant une porte qui répond ce qu'on lui dit. */
async function reading(answers: readonly (KernelChatsAnswer | 'never')[]) {
  const bench = await kernelBench();
  const phone = bench.another();
  await phone.create(CODE, 'alphanumeric');
  await keepMessage({ gateway: bench.gateway, vault: phone }, { text: { content: SAID, language: 'fr', translations: [] }, ref: { conversationId: 'c-awa', messageId: 'm-9', wasE2EE: false } });
  await phone.leave();
  const session = createKernelSession({ createVault: () => bench.vault, identity: () => 'u:lea', watchIdentity: () => () => undefined, watchState: () => () => undefined, document, window });
  const asked: AbortSignal[] = [];
  const opened: { readonly place: KernelChatsPlace; readonly phase: string }[] = [];
  const host = await mounter.mount(
    <KernelScreen
      session={session}
      account="u:lea"
      text={kernelTextOf('fr')}
      names={[]}
      sendPasswordLink={async () => true}
      onLeave={() => undefined}
      onOpenLink={() => undefined}
      onOpenConversation={(place) => void opened.push({ place, phase: bench.vault.store.getState().phase.kind })}
      chats={{ answer: (_origin, signal) => {
        const answer = answers[asked.push(signal) - 1] ?? 'never';
        return answer === 'never' ? new Promise(() => undefined) : Promise.resolve(answer);
      } }}
    />,
  );
  const shows = (selector: string) => mounter.settleUntil(() => host.querySelector(selector) !== null, selector);
  const press = async (selector: string) => {
    await shows(selector);
    await mounter.click(host.querySelector<HTMLElement>(selector) as HTMLElement);
  };
  await shows('[data-kernel-code-form] input');
  mounter.type(host, '[data-kernel-code-form] input', CODE);
  await act(async () => void host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await press('[data-kernel-tab="CONVERSATIONS"]');
  await press('[data-kernel-entry]');
  await shows(OPEN);
  const button = () => host.querySelector<HTMLButtonElement>(OPEN);
  const refusal = () => host.querySelector('[data-kernel-refusal] .kit-note__phrase')?.textContent ?? null;
  return { host, asked, opened, press, button, refusal };
}

describe('« Voir dans la conversation », sous un message gardé (#26055)', () => {
  test('le Kernel est refermé quand la conversation s’ouvre, sur ce message', async () => {
    const s = await reading(['reachable']);
    expect(s.button()?.textContent).toBe('Voir dans la conversation');
    await s.press(OPEN);
    await mounter.settleUntil(() => s.opened.length > 0, 'la conversation');
    expect(s.opened).toEqual([{ place: { conversationId: 'c-awa', messageId: 'm-9' }, phase: 'loading' }]);
    expect(s.host.textContent).not.toContain(SAID);
  });

  test('pendant la question, un second toucher n’en pose pas une autre', async () => {
    const s = await reading(['never']);
    await s.press(OPEN);
    expect(s.button()?.getAttribute('aria-busy')).toBe('true');
    await s.press(OPEN);
    expect([s.asked.length, s.opened.length, s.refusal()]).toEqual([1, 0, null]);
  });

  for (const [answer, phrase] of [
    ['gone', 'Cette conversation n’existe plus. Ta copie reste dans le Kernel.'],
    ['unreachable', 'Impossible d’ouvrir la conversation. Vérifie ta connexion.'],
  ] as const) {
    test(`« ${phrase} » : on reste devant la copie, et on peut redemander`, async () => {
      const s = await reading([answer, 'reachable']);
      await s.press(OPEN);
      await mounter.settleUntil(() => s.refusal() !== null, 'le refus');
      expect([s.refusal(), s.opened.length]).toEqual([phrase, 0]);
      await mounter.settleUntil(() => s.host.querySelector('[data-kernel-refusal] [role="status"]')?.textContent === phrase, 'le refus dit à voix haute');
      expect(s.host.querySelector('[data-kernel-kept-text]')?.textContent).toBe(SAID);
      await s.press(OPEN);
      await mounter.settleUntil(() => s.opened.length > 0, 'la conversation');
    });
  }

  test('le message a disparu : on le dit, et le bouton n’offre plus que la conversation', async () => {
    const s = await reading(['message-gone']);
    await s.press(OPEN);
    await mounter.settleUntil(() => s.refusal() !== null, 'le refus');
    expect(s.refusal()).toBe('Ce message n’est plus dans la conversation. Ta copie reste dans le Kernel.');
    expect(s.host.querySelector('[data-kernel-kept-text]')?.textContent).toBe(SAID);
    expect(s.button()?.textContent).toBe('Ouvrir la conversation');
    await s.press(OPEN);
    expect([s.asked.length, s.opened.map(({ place }) => place)]).toEqual([1, [{ conversationId: 'c-awa', messageId: null }]]);
  });

  test('message refermé pendant la question : plus personne ne part dans la conversation', async () => {
    const s = await reading(['never']);
    await s.press(OPEN);
    await s.press('[data-kernel-action="close-viewer"]');
    expect(s.asked[0]?.aborted).toBe(true);
    expect(s.opened).toEqual([]);
  });
});
