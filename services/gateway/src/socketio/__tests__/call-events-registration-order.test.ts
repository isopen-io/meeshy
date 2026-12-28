/**
 * L'inventaire de ce qu'un appel écoute sur une socket, DANS L'ORDRE (appels-12, #26465).
 *
 * `setupCallEvents` se découpe gestionnaire par gestionnaire. Ce témoin joue la vraie méthode sur une socket
 * factice et compare la liste des noms écoutés à une liste gravée : un gestionnaire oublié, doublé ou déplacé
 * rougit. `call:toggle-*` et `disconnect` comptent autant que les autres : le premier suit `call:signal`, le second
 * vient en dernier.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { CallService } from '../../services/CallService';
import { CallEventsHandler } from '../CallEventsHandler';
import type { MeeshyIOServer, MeeshySocket } from '../typed-socket';

const LISTENED_IN_ORDER = [
  'presence:app-state',
  'call:check-active',
  'call:initiate',
  'call:join',
  'call:leave',
  'call:force-leave',
  'call:signal',
  'call:toggle-audio',
  'call:toggle-video',
  'call:toggle-screen',
  'call:end',
  'call:heartbeat',
  'call:quality-report',
  'call:reconnecting',
  'call:reconnected',
  'call:transcription-active',
  'call:transcription-segment',
  'call:request-ice-servers',
  'call:backgrounded',
  'call:foregrounded',
  'call:screen-capture-detected',
  'call:analytics',
  'call:quality-feedback',
  'call:recording-request',
  'call:recording-consent',
  'call:recording-stop',
  'call:invite-participant',
  'call:mute-participant',
  'call:reaction',
  'call:frame-select',
  'call:preview-request',
  'call:preview-signal',
  // #26712 — la coupure se lit avant que la socket quitte ses salles.
  'disconnecting',
  'disconnect',
];

const listenedBySetup = (): readonly string[] => {
  const names: string[] = [];
  const socket = { id: 'socket-1', data: {}, on: (name: string) => names.push(name) };
  const handler = new CallEventsHandler({} as unknown as PrismaClient, {} as unknown as CallService);
  try {
    handler.setupCallEvents(socket as unknown as MeeshySocket, {} as unknown as MeeshyIOServer, () => undefined);
    return names;
  } finally {
    handler.destroy();
  }
};

describe('setupCallEvents', () => {
  it('écoute chaque événement d’appel une fois, dans l’ordre gravé', () => {
    expect(listenedBySetup()).toEqual(LISTENED_IN_ORDER);
  });
});
