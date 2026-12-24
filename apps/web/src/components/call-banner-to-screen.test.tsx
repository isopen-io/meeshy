import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { useViewHold, useViewMotion, type CallView, type ViewMotion } from '@/lib/calls/use-pill-motion';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { patchPrototype } from '@/test-support/prototype-patch';

/** #24324 — l'écran d'appel part du cadre où le doigt a laissé la bannière étirée (`CallPipMorph.handOff` d'iOS). */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const RELEASED = 'inset(4px 6px 300px 6px round 14px)';

let host: HTMLDivElement;
let root: Root;
let played: Keyframe[][] = [];
let rendre = (): void => undefined;

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

beforeEach(() => {
  played = [];
  rendre = patchPrototype(HTMLElement.prototype, 'animate', { configurable: true, value: (frames: Keyframe[]) => (played.push(frames), { finished: Promise.resolve(), cancel: () => undefined }) });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  rendre();
});

function Screen({ motion }: { readonly motion: ViewMotion }) {
  const element = useRef<HTMLDivElement>(null);
  useViewMotion(element, motion);
  return <div ref={element} data-screen="" />;
}

function Layer({ view, released }: { readonly view: CallView | null; readonly released: boolean }) {
  const { screen } = useViewHold(view, () => undefined);
  return (
    <>
      {view === null ? <div {...(released ? { 'data-call-banner-released': RELEASED } : {})} /> : null}
      {screen === null ? null : <Screen motion={screen} />}
    </>
  );
}

describe('de la bannière étirée à l’écran d’appel', () => {
  test('l’écran s’ouvre depuis le cadre et le rayon laissés, par la découpe seule', () => {
    act(() => root.render(<Layer view={null} released />));
    act(() => root.render(<Layer view="screen" released />));
    expect(played).toEqual([[{ clipPath: RELEASED }, { clipPath: 'inset(0px 0px 0px 0px round 0px)' }]]);
  });

  test('sans tirage, rien ne part d’un cadre', () => {
    act(() => root.render(<Layer view={null} released={false} />));
    act(() => root.render(<Layer view="screen" released={false} />));
    expect(played.flat().some((frame) => 'clipPath' in frame)).toBe(false);
  });
});
