import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { TypingPillBody } from './sync-pill-typing';

/** QUELQU'UN ÉCRIT AILLEURS (#25339) — la seule entrée en grande taille, et elle mène à la conversation. */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

describe('TypingPillBody', () => {
  test('dit qui écrit, avec la loi du roster, dans un bouton de 44 px qui vise la conversation', async () => {
    const host = await mount(<TypingPillBody target={{ conversationId: 'c-1', names: ['Ana', 'Bo'] }} />);
    const pill = host.querySelector<HTMLButtonElement>('[data-sync-pill="typing"]');
    expect(pill?.tagName).toBe('BUTTON');
    expect(pill?.textContent).toContain('Ana');
    expect(pill?.textContent).toContain('Bo');
    expect(pill?.getAttribute('data-sync-pill-conversation')).toBe('c-1');
    expect(pill?.className).toContain('min-h-11');
  });
});
