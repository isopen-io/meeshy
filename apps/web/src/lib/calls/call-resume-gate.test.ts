import { afterEach, describe, expect, test } from 'bun:test';

import { contentFirst } from '@/lib/view/content-first';

import { callResumeGate } from './call-resume-gate';
import { callStore, type ActiveCall } from './call-store';

/**
 * #25659 — la bannière « Reprendre l'appel » ne passe plus avant le premier média d'une story : elle attend que la
 * route ait montré son contenu, sauf si un appel vit déjà ici, dont elle ne retarde pas la reprise.
 */

afterEach(() => callStore.setState({ call: null }));

const never = () => undefined;
const call = { callId: 'call-1', phase: { kind: 'connected' } } as unknown as ActiveCall;

const state = async (gate: Promise<void>) => {
  let settled = false;
  void gate.then(() => (settled = true));
  await Promise.resolve();
  await Promise.resolve();
  return settled;
};

describe('la bannière de reprise attend le contenu de la route (#25659)', () => {
  test('sur une story ouverte à froid, elle attend que le contenu soit montré', async () => {
    const story = contentFirst('/story/st-video', never);
    const gate = callResumeGate(story);
    expect(await state(gate)).toBe(false);
    story.release();
    expect(await state(gate)).toBe(true);
  });

  test('ailleurs, elle part tout de suite', async () => {
    expect(await state(callResumeGate(contentFirst('/conversations', never)))).toBe(true);
  });

  test('un appel déjà là ne l’attend pas', async () => {
    callStore.setState({ call });
    expect(await state(callResumeGate(contentFirst('/story/st-video', never)))).toBe(true);
  });

  test('un appel qui arrive pendant l’attente la libère', async () => {
    const gate = callResumeGate(contentFirst('/story/st-video', never));
    expect(await state(gate)).toBe(false);
    callStore.setState({ call });
    expect(await state(gate)).toBe(true);
  });
});
