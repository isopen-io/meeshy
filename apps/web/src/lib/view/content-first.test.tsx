import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CONTENT_FIRST_CAP_MS, contentFirst, type ContentFirst } from './content-first';
import { useContentShown } from './use-content-shown';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  mounter.unmountAll();
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const manualTimer = () => {
  const pending: { fn: () => void; ms: number }[] = [];
  return {
    timer: (fn: () => void, ms: number) => pending.push({ fn, ms }),
    fire: () => pending.forEach((entry) => entry.fn()),
    delays: () => pending.map((entry) => entry.ms),
  };
};

/** `true` si la promesse est résolue après que la file des microtâches s'est vidée. */
const isSettled = async (promise: Promise<void>): Promise<boolean> => {
  let settled = false;
  void promise.then(() => {
    settled = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return settled;
};

const held = () => contentFirst('/story/st-video', manualTimer().timer);

describe('le contenu d’abord : la coquille attend le premier média d’une story ouverte à froid (#25632)', () => {
  test('arrivée sur le lecteur d’une story : la coquille attend', async () => {
    expect(await Promise.all(['/story/st-video', '/story/st-video/'].map((path) => isSettled(contentFirst(path, manualTimer().timer).shown)))).toEqual([false, false]);
  });

  test('arrivée ailleurs : la coquille part tout de suite', async () => {
    const paths = ['/', '/chats', '/story', '/stories', '/story/a/b', '/c/abc', '/u/nour'];
    expect(await Promise.all(paths.map((path) => isSettled(contentFirst(path, manualTimer().timer).shown)))).toEqual(paths.map(() => true));
  });

  test('libérée par le lecteur, la coquille part', async () => {
    const gate = held();
    gate.release();

    expect(await isSettled(gate.shown)).toBe(true);
  });

  test('un lecteur qui ne montre jamais rien ne la retient pas au-delà du plafond', async () => {
    const clock = manualTimer();
    const gate = contentFirst('/story/st-video', clock.timer);

    expect(clock.delays()).toEqual([CONTENT_FIRST_CAP_MS]);
    clock.fire();
    expect(await isSettled(gate.shown)).toBe(true);
  });
});

function Reader({ shown, gate }: { readonly shown: boolean; readonly gate: ContentFirst }) {
  useContentShown(shown, gate);
  return null;
}

describe('le lecteur libère la coquille (#25632)', () => {
  test('tant que le contenu n’est pas montré, la coquille attend ; montré, elle part', async () => {
    const gate = held();
    const host = await mounter.mount(<Reader shown={false} gate={gate} />);
    expect(await isSettled(gate.shown)).toBe(false);

    await mounter.rerender(host, <Reader shown gate={gate} />);
    expect(await isSettled(gate.shown)).toBe(true);
  });

  test('quitté avant son contenu, le lecteur ne retient rien derrière lui', async () => {
    const gate = held();
    await mounter.mount(<Reader shown={false} gate={gate} />);

    mounter.unmountAll();
    expect(await isSettled(gate.shown)).toBe(true);
  });
});
