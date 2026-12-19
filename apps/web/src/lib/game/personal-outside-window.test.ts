import { describe, expect, test } from 'bun:test';

import { OUTSIDE_WINDOW_NOTICE_MS, outsideWindowNoticeShown, personalWindowLabel } from './personal-outside-window';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import type { SocketClient, SocketHandler } from '@/lib/net/socket';

import { isOutsideWindowPayload, notePersonalOutsideWindow, outsideWindowWatcher, personalOutsideWindowAt } from './personal-outside-window-store';

/**
 * « POUR TOI » SE VOIT (#21268, option A) — la carte dit sa plage (« de 17:00 à 20:00 ») et, quand un geste qui
 * aurait compté arrive hors de la plage, elle le DIT un moment au lieu de le perdre en silence.
 */
describe('l’avis « hors plage »', () => {
  const now = new Date('2026-10-06T10:00:00.000Z');
  const ago = (ms: number): number => now.getTime() - ms;

  test('se montre juste après un geste hors plage, avant comme après la plage', () => {
    expect(outsideWindowNoticeShown({ at: ago(2_000), phase: 'upcoming', now })).toBe(true);
    expect(outsideWindowNoticeShown({ at: ago(2_000), phase: 'missed', now })).toBe(true);
  });

  test('s’efface après un moment', () => {
    expect(outsideWindowNoticeShown({ at: ago(OUTSIDE_WINDOW_NOTICE_MS - 1), phase: 'upcoming', now })).toBe(true);
    expect(outsideWindowNoticeShown({ at: ago(OUTSIDE_WINDOW_NOTICE_MS), phase: 'upcoming', now })).toBe(false);
  });

  test('ne se montre ni pendant la plage, ni une fois la mission faite, ni sans geste', () => {
    expect(outsideWindowNoticeShown({ at: ago(1_000), phase: 'active', now })).toBe(false);
    expect(outsideWindowNoticeShown({ at: ago(1_000), phase: 'completed', now })).toBe(false);
    expect(outsideWindowNoticeShown({ at: null, phase: 'upcoming', now })).toBe(false);
  });

  test('un avis plus récent que l’horloge de la carte (qui ne bat qu’à la minute) se montre aussitôt', () => {
    expect(outsideWindowNoticeShown({ at: now.getTime() + 30_000, phase: 'upcoming', now })).toBe(true);
  });
});

describe('le magasin de l’avis', () => {
  test('retient l’instant du geste, puis l’oublie de lui-même passé le délai', async () => {
    notePersonalOutsideWindow(1_000, 5);
    expect(personalOutsideWindowAt()).toBe(1_000);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(personalOutsideWindowAt()).toBeNull();
  });

  test('un nouveau geste repousse l’oubli', async () => {
    notePersonalOutsideWindow(1_000, 15);
    await new Promise((resolve) => setTimeout(resolve, 8));
    notePersonalOutsideWindow(2_000, 15);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(personalOutsideWindowAt()).toBe(2_000);
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(personalOutsideWindowAt()).toBeNull();
  });
});

describe('la plage, en heures du lecteur', () => {
  test('dit le début et la fin à l’heure murale du fuseau, dans la langue de l’interface', () => {
    expect(personalWindowLabel({ startsAt: '2026-10-06T15:00:00.000Z', endsAt: '2026-10-06T18:00:00.000Z', language: 'fr', timeZone: 'Europe/Paris' })).toEqual({
      start: '17:00',
      end: '20:00',
    });
  });

  test('une plage illisible ne dit rien', () => {
    expect(personalWindowLabel({ startsAt: 'pas une date', endsAt: '2026-10-06T18:00:00.000Z', language: 'fr' })).toBeNull();
  });
});

describe('l’écoute de game:missions-updated', () => {
  test('seule une charge qui porte personalOutsideWindow: true est un avis — un serveur d’avant n’en envoie pas', () => {
    expect(isOutsideWindowPayload({ dayKey: '2026-10-06', personalOutsideWindow: true })).toBe(true);
    for (const payload of [{ dayKey: '2026-10-06' }, { dayKey: '2026-10-06', personalOutsideWindow: 'oui' }, null, undefined, 'x']) {
      expect(isOutsideWindowPayload(payload)).toBe(false);
    }
  });

  test('accrochée à la socket, elle retient l’avis, puis se détache', () => {
    const handlers = new Map<string, SocketHandler>();
    const socket = {
      on: (event: string, handler: SocketHandler) => handlers.set(event, handler),
      off: (event: string) => handlers.delete(event),
    } as unknown as SocketClient;
    const detach = outsideWindowWatcher(socket);
    notePersonalOutsideWindow(1, 1);
    handlers.get(SERVER_EVENTS.GAME_MISSIONS_UPDATED)?.({ dayKey: '2026-10-06' });
    expect(personalOutsideWindowAt()).toBe(1);
    handlers.get(SERVER_EVENTS.GAME_MISSIONS_UPDATED)?.({ dayKey: '2026-10-06', personalOutsideWindow: true });
    expect(personalOutsideWindowAt()).not.toBe(1);
    detach();
    expect(handlers.has(SERVER_EVENTS.GAME_MISSIONS_UPDATED)).toBe(false);
  });
});
