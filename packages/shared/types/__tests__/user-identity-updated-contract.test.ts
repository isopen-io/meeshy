import { describe, expect, it } from 'vitest';
import { SERVER_EVENTS } from '../socketio-events';
import type { ServerToClientEvents, UserIdentityUpdatedEventData } from '../socketio-events';

describe('user:identity-updated — une identité qui change atteint les caches (#23310)', () => {
  it('suit la convention entité:action-mot avec traits d’union', () => {
    expect(SERVER_EVENTS.USER_IDENTITY_UPDATED).toBe('user:identity-updated');
    expect(SERVER_EVENTS.USER_IDENTITY_UPDATED).toMatch(/^[a-z]+:[a-z]+(-[a-z]+)*$/);
  });

  it('ne transporte que le sujet et sa version, aucun champ d’identité', () => {
    const payload: UserIdentityUpdatedEventData = { userId: 'u', identityVersion: '0123456789abcdef' };
    const listener: ServerToClientEvents[typeof SERVER_EVENTS.USER_IDENTITY_UPDATED] = (data) => {
      expect(Object.keys(data).sort()).toEqual(['identityVersion', 'userId']);
    };
    listener(payload);
  });

  it('laisse user:updated et user:profile-changed inchangés (rétrocompatible)', () => {
    expect(SERVER_EVENTS.USER_UPDATED).toBe('user:updated');
    expect(SERVER_EVENTS.USER_PROFILE_CHANGED).toBe('user:profile-changed');
  });
});
