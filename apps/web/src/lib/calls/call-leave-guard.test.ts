import { describe, expect, test } from 'bun:test';

import { bindCallLeaveGuard } from './call-leave-guard';
import { createCallStore, type ActiveCall, type CallPhase } from './call-store';

const call = (phase: CallPhase): ActiveCall =>
  ({ callId: 'call-1', conversationId: 'c', media: 'audio', direction: 'outgoing', phase }) as unknown as ActiveCall;

const setup = ({ shell = false }: { readonly shell?: boolean } = {}) => {
  const store = createCallStore();
  const listeners = new Set<(event: BeforeUnloadEvent) => void>();
  const target = {
    addEventListener: (_: 'beforeunload', l: (event: BeforeUnloadEvent) => void) => void listeners.add(l),
    removeEventListener: (_: 'beforeunload', l: (event: BeforeUnloadEvent) => void) => void listeners.delete(l),
  };
  const stop = bindCallLeaveGuard({ store, target, shell });
  const phase = (p: CallPhase | null) => store.setState({ call: p === null ? null : call(p) });
  const leave = (): { prevented: boolean; value: unknown } => {
    const event = { prevented: false, returnValue: undefined as unknown, preventDefault() { this.prevented = true; } };
    listeners.forEach((l) => l(event as unknown as BeforeUnloadEvent));
    return { prevented: event.prevented, value: event.returnValue };
  };
  return { listeners, phase, leave, stop };
};

describe('bindCallLeaveGuard — fermer l’onglet pendant un appel demande confirmation', () => {
  (['outgoing', 'connecting', 'connected', 'reconnecting'] as const).forEach((kind) =>
    test(`appel ${kind} : le départ est retenu`, () => {
      const t = setup();
      t.phase({ kind });
      expect(t.listeners.size).toBe(1);
      expect(t.leave()).toEqual({ prevented: true, value: '' });
    }),
  );

  test('aucun appel : rien n’est retenu', () => {
    const t = setup();
    expect(t.listeners.size).toBe(0);
    t.phase(null);
    expect(t.leave().prevented).toBe(false);
  });

  test('sonnerie entrante : rien n’est retenu', () => {
    const t = setup();
    t.phase({ kind: 'incoming' });
    expect(t.listeners.size).toBe(0);
  });

  test('écran de fin : l’écouteur est retiré', () => {
    const t = setup();
    t.phase({ kind: 'connected' });
    t.phase({ kind: 'ended', reason: 'remote', detail: null });
    expect(t.listeners.size).toBe(0);
  });

  test('connecté puis reconnexion : un seul écouteur', () => {
    const t = setup();
    t.phase({ kind: 'connected' });
    t.phase({ kind: 'reconnecting' });
    expect(t.listeners.size).toBe(1);
  });

  test('coque : aucun écouteur, même en appel', () => {
    const t = setup({ shell: true });
    t.phase({ kind: 'connected' });
    expect(t.listeners.size).toBe(0);
  });

  test('détachement : l’écouteur est retiré en plein appel', () => {
    const t = setup();
    t.phase({ kind: 'connected' });
    t.stop();
    expect(t.listeners.size).toBe(0);
    t.phase({ kind: 'connecting' });
    expect(t.listeners.size).toBe(0);
  });

  test('appel déjà vivant à la pose : retenu aussitôt', () => {
    const store = createCallStore();
    store.setState({ call: call({ kind: 'connected' }) });
    const listeners = new Set<unknown>();
    bindCallLeaveGuard({ store, shell: false, target: { addEventListener: (_, l) => void listeners.add(l), removeEventListener: (_, l) => void listeners.delete(l) } });
    expect(listeners.size).toBe(1);
  });

  test('deux ponts sur la même fenêtre (connexion refaite en plein appel) : détacher l’ancien laisse le neuf retenir', () => {
    const store = createCallStore();
    store.setState({ call: call({ kind: 'connected' }) });
    const target = new EventTarget();
    const stopOld = bindCallLeaveGuard({ store, target, shell: false });
    bindCallLeaveGuard({ store, target, shell: false });
    stopOld();
    const event = new Event('beforeunload', { cancelable: true });
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});
