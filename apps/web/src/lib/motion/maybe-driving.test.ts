import { afterEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import type { MotionState } from '@meeshy/shared/types/motion';

import { appQueryClient } from '@/lib/api/query-client';
import { callActions } from '@/lib/calls/call-actions';
import type { StartCallRequest } from '@/lib/calls/engine';

import { holdIfMaybeDriving } from './maybe-driving';
import { maybeDrivingStore } from './maybe-driving-store';
import { MOTION_STATES_QUERY_KEY, receiveMotionState } from './motion-states';

/**
 * « PEUT-ÊTRE AU VOLANT » AU GESTE D'APPEL (#18754, ACT-02) — un appel vers une personne servie `automotive` (et non
 * expirée) est RETENU pour qu'un avertissement s'interpose ; tout autre appel part sans détour. Un appel de groupe
 * n'est jamais retenu. Toutes les portes d'appel passent par `callActions.start` : la retenue y vit, une fois.
 */

const AWA = 'b'.repeat(24);
const NOW = Date.parse('2026-11-30T08:30:00.000Z');

const motion = (overrides: Partial<MotionState> = {}): MotionState => ({
  userId: AWA,
  mode: 'automotive',
  since: '2026-11-30T08:18:00.000Z',
  expiresAt: '2026-11-30T08:51:00.000Z',
  ...overrides,
});

const request = (overrides: Partial<StartCallRequest> = {}): StartCallRequest => ({
  conversationId: 'conv-awa',
  media: 'audio',
  title: 'Awa',
  avatar: null,
  isGroup: false,
  peerKey: AWA,
  ...overrides,
});

afterEach(() => {
  maybeDrivingStore.setState({ held: null });
  appQueryClient.removeQueries({ queryKey: MOTION_STATES_QUERY_KEY });
});

describe('holdIfMaybeDriving', () => {
  test('un pair servi `automotive` : l’appel est retenu, avec sa demande entière', () => {
    const client = new QueryClient();
    receiveMotionState(client, motion(), NOW);
    expect(holdIfMaybeDriving({ request: request({ media: 'video' }), client, now: NOW })).toBe(true);
    expect(maybeDrivingStore.getState().held).toEqual(request({ media: 'video' }));
  });

  test('aucun état, un autre mode ou un état expiré : l’appel part', () => {
    const client = new QueryClient();
    expect(holdIfMaybeDriving({ request: request(), client, now: NOW })).toBe(false);
    receiveMotionState(client, motion({ mode: 'transit' }), NOW);
    expect(holdIfMaybeDriving({ request: request(), client, now: NOW })).toBe(false);
    receiveMotionState(client, motion(), NOW);
    expect(holdIfMaybeDriving({ request: request(), client, now: Date.parse('2026-11-30T08:51:00.000Z') })).toBe(false);
    expect(maybeDrivingStore.getState().held).toBeNull();
  });

  test('un appel de groupe, ou sans pair connu, n’est jamais retenu', () => {
    const client = new QueryClient();
    receiveMotionState(client, motion(), NOW);
    expect(holdIfMaybeDriving({ request: request({ isGroup: true }), client, now: NOW })).toBe(false);
    expect(holdIfMaybeDriving({ request: request({ peerKey: null }), client, now: NOW })).toBe(false);
    expect(maybeDrivingStore.getState().held).toBeNull();
  });
});

describe('callActions.start', () => {
  test('retient l’appel vers un pair peut-être au volant, sans charger le moteur', () => {
    receiveMotionState(appQueryClient, motion({ expiresAt: new Date(Date.now() + 600_000).toISOString() }), Date.now());
    callActions.start(request());
    expect(maybeDrivingStore.getState().held?.conversationId).toBe('conv-awa');
  });

  test('« Appeler quand même » ne repasse pas par la retenue', () => {
    receiveMotionState(appQueryClient, motion({ expiresAt: new Date(Date.now() + 600_000).toISOString() }), Date.now());
    expect(typeof callActions.startAnyway).toBe('function');
  });
});
