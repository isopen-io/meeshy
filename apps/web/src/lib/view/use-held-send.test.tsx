import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';

import { pendingAttachmentOf, type PendingAttachment } from '@/lib/send/attachments';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useHeldSend } from './use-held-send';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(unmountAll);
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

/** Un second vocal arrivé pendant la question (#16352) n'existe nulle part ailleurs que dans cet appel. */
test('un second vocal reçu pendant la question rejoint le plateau, et part avec le premier', async () => {
  let plate: readonly PendingAttachment[] = [];
  let settle: () => void = () => undefined;
  const sent: string[][] = [];
  let held!: ReturnType<typeof useHeldSend>;
  const before = { warm: () => undefined, settle: () => new Promise<void>((resolve) => void (settle = resolve)) };
  function Host() {
    held = useHeldSend({
      before,
      binding: 'u_ada',
      kept: true,
      pending: () => plate,
      hold: (next) => void (plate = next),
      release: () => void sent.push(plate.map(({ name }) => name)),
    });
    return null;
  }
  await mount(<Host />);
  const voice = (name: string) => pendingAttachmentOf(new File([name], name, { type: 'audio/webm' }));
  const first = voice('un.webm');

  expect(held([first], 0)).toBe(true);
  expect(held([first, voice('deux.webm')], 0)).toBe(true);
  settle();
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(sent).toEqual([['un.webm', 'deux.webm']]);
});
