import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { createMediaCoordinator } from '@/lib/view/media-coordinator';
import { followDucking } from '@/lib/view/interruption-duck';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { bindCallRingPlayback, callPlaybackStateOf, callRingPlaybackEffect, type CallPlaybackState, type CallRingPlaybackEffect } from './call-ring-playback';
import { baseCall } from './engine-session';
import { CALL_WAITING_HANDOFF_MS } from '@meeshy/shared/types/call-rules';

import { createCallStore, type ActiveCall, type CallPhase } from './call-store';

/**
 * **UN APPEL PREND LE SON DE MEESHY** (#25901) — la loi `CallRingPlaybackLaw` d'iOS (#11063), cas pour cas, puis ses
 * effets sur le coordinateur.
 */
beforeAll(() => ensureHappyDomRegistered());
afterAll(async () => releaseHappyDomIfRegistered());

const callIn = (kind: CallPhase['kind'], direction: 'incoming' | 'outgoing' = 'incoming'): ActiveCall =>
  baseCall({ conversationId: 'c1', media: 'audio', title: 'Grace', avatar: null, isGroup: false }, direction, { kind } as CallPhase);
const ended = (): ActiveCall => ({ ...callIn('connected'), phase: { kind: 'ended', reason: 'local', detail: null } });
/** La reprise attend un tour, comme `resumeAfterSystemCall` iOS : un repos transitoire ne relance rien. */
const settle = (): Promise<void> => Promise.resolve();

describe('la loi : état d’avant → état d’après → effet', () => {
  const cases: readonly (readonly [CallPlaybackState, CallPlaybackState, CallRingPlaybackEffect])[] = [
    ['idle', 'ringing-in', 'duck'],
    ['idle', 'active', 'interrupt'],
    ['idle', 'idle', 'none'],
    ['ringing-in', 'ringing-in', 'none'],
    ['ringing-in', 'active', 'interruptAndRestore'],
    ['ringing-in', 'idle', 'restore'],
    ['active', 'active', 'none'],
    ['active', 'idle', 'none'],
    ['active', 'ringing-in', 'none'],
  ];
  for (const [from, to, effect] of cases) {
    test(`${from} → ${to} : ${effect}`, () => {
      expect(callRingPlaybackEffect(from, to)).toBe(effect);
    });
  }

  test('les phases se rangent comme `CallState.isActive` iOS', () => {
    expect(callPlaybackStateOf(null)).toBe('idle');
    expect(callPlaybackStateOf(callIn('incoming'))).toBe('ringing-in');
    expect(callPlaybackStateOf(callIn('outgoing', 'outgoing'))).toBe('active');
    expect(callPlaybackStateOf(callIn('connecting'))).toBe('active');
    expect(callPlaybackStateOf(callIn('connected'))).toBe('active');
    expect(callPlaybackStateOf(callIn('reconnecting'))).toBe('active');
    expect(callPlaybackStateOf({ ...callIn('connected'), phase: { kind: 'ended', reason: 'local', detail: null } })).toBe('idle');
  });
});

function setup() {
  const store = createCallStore();
  const coordinator = createMediaCoordinator();
  const timers: { fn: () => void; ms: number }[] = [];
  const unbind = bindCallRingPlayback({ store, coordinator, schedule: (fn, ms) => void timers.push({ fn, ms }) });
  const set = (call: ActiveCall | null): void => store.setState({ call });
  const elapse = (): void => {
    for (const timer of timers.splice(0)) timer.fn();
  };
  return { store, coordinator, unbind, set, timers, elapse };
}

function playing(coordinator: ReturnType<typeof createMediaCoordinator>, id = 'm1') {
  const log: string[] = [];
  const element = document.createElement('audio');
  element.volume = 1;
  const detach = followDucking(element, coordinator);
  coordinator.claim(id, () => log.push('pause'), () => log.push('resume'));
  return { log, element, detach };
}

describe('ses effets', () => {
  test('la sonnerie entrante baisse le son sans arrêter', () => {
    const { coordinator, set } = setup();
    const media = playing(coordinator);
    set(callIn('incoming'));
    expect(media.element.volume).toBeCloseTo(0.3);
    expect(media.log).toEqual([]);
    expect(coordinator.ducked()).toBe(true);
  });

  test('décrocher arrête (interrompu), rend le volume ; le retour au repos reprend', async () => {
    const { coordinator, set } = setup();
    const media = playing(coordinator);
    set(callIn('incoming'));
    set(callIn('connecting'));
    expect(media.log).toEqual(['pause']);
    expect(coordinator.interrupted()).toBe(true);
    expect(media.element.volume).toBe(1);
    set(callIn('connected'));
    expect(media.log).toEqual(['pause']);
    set(ended());
    set(null);
    await settle();
    expect(coordinator.interrupted()).toBe(false);
    expect(media.log).toEqual(['pause', 'resume']);
  });

  test('un appel composé arrête tout de suite ; le panneau de fin ne reprend pas, le retour au repos oui', async () => {
    const { coordinator, set } = setup();
    const media = playing(coordinator);
    set(callIn('outgoing', 'outgoing'));
    expect(media.log).toEqual(['pause']);
    set(ended());
    await settle();
    expect(media.log).toEqual(['pause']);
    expect(coordinator.interrupted()).toBe(true);
    set(null);
    await settle();
    expect(media.log).toEqual(['pause', 'resume']);
  });

  test('un nouvel appel qui chasse le panneau de fin ne relance pas le vocal une fraction de seconde', async () => {
    const { coordinator, set } = setup();
    const media = playing(coordinator);
    set(callIn('connected'));
    set(ended());
    set(null);
    set(callIn('incoming'));
    await settle();
    expect(media.log).toEqual(['pause']);
    expect(coordinator.interrupted()).toBe(true);
    expect(coordinator.ducked()).toBe(true);
    set(callIn('connecting'));
    set(ended());
    set(null);
    await settle();
    expect(media.log).toEqual(['pause', 'resume']);
    expect(coordinator.ducked()).toBe(false);
  });

  test('prendre l’appel en attente passe par le repos le temps de la passation : rien ne reprend entre les deux appels', async () => {
    const { coordinator, set, timers, elapse } = setup();
    const media = playing(coordinator);
    set(callIn('connected'));
    set(null);
    await settle();
    expect(media.log).toEqual(['pause']);
    expect(timers.every(({ ms }) => ms > CALL_WAITING_HANDOFF_MS)).toBe(true);
    set(callIn('connecting'));
    elapse();
    expect(media.log).toEqual(['pause']);
    expect(coordinator.interrupted()).toBe(true);
    set(ended());
    set(null);
    await settle();
    expect(media.log).toEqual(['pause', 'resume']);
  });

  test('un appel remis au repos sans panneau de fin reprend la lecture passé la fenêtre de passation', async () => {
    const { coordinator, set, elapse } = setup();
    const media = playing(coordinator);
    set(callIn('connected'));
    set(null);
    await settle();
    expect(media.log).toEqual(['pause']);
    elapse();
    expect(media.log).toEqual(['pause', 'resume']);
    expect(coordinator.interrupted()).toBe(false);
  });

  test('une sonnerie non décrochée rend le volume, sans pause ni reprise', () => {
    const { coordinator, set } = setup();
    const media = playing(coordinator);
    set(callIn('incoming'));
    set(null);
    expect(media.element.volume).toBe(1);
    expect(media.log).toEqual([]);
    expect(coordinator.ducked()).toBe(false);
  });

  test('une pause voulue avant l’appel survit : rien ne reprend', async () => {
    const { coordinator, set } = setup();
    const media = playing(coordinator);
    coordinator.release('m1');
    set(callIn('outgoing', 'outgoing'));
    set(null);
    await settle();
    expect(media.log).toEqual([]);
  });

  test('« Ensemble » se tait sans pause pendant l’appel', async () => {
    const { muteDuringInterruptions } = await import('@/lib/view/interruption-mute');
    const { coordinator, set } = setup();
    const element = document.createElement('video');
    let pauses = 0;
    element.pause = () => void (pauses += 1);
    muteDuringInterruptions(element, coordinator);
    set(callIn('connected'));
    expect(element.muted).toBe(true);
    set(ended());
    set(null);
    await settle();
    expect(element.muted).toBe(false);
    expect(pauses).toBe(0);
  });

  test('le volume que l’utilisateur a changé pendant la sonnerie est le sien', () => {
    const { coordinator, set } = setup();
    const media = playing(coordinator);
    set(callIn('incoming'));
    media.element.volume = 0.8;
    set(null);
    expect(media.element.volume).toBe(0.8);
  });

  test('le détachement rend le son et relâche l’interruption', () => {
    const { coordinator, set, unbind } = setup();
    set(callIn('incoming'));
    set(callIn('connected'));
    unbind();
    expect(coordinator.interrupted()).toBe(false);
    expect(coordinator.ducked()).toBe(false);
  });
});
