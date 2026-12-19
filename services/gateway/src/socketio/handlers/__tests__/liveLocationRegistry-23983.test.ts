/**
 * #23983 — LA PORTE D'ÉCRITURE DU REGISTRE, éprouvée comme UNITÉ.
 *
 * Ces témoins ne sont pas un doublon des 28 suites de la famille : celles-ci
 * exercent la porte À TRAVERS les verbes du handler, où une écriture qui
 * sauterait le miroir est indiscernable d'une écriture qui le republie — c'est
 * exactement ce que l'en-tête de #23600 appelle « une dérive de miroir ne rougit
 * pas ». Posés sur l'unité, les mêmes faits deviennent observables : chaque
 * geste y rend DEUX effets, et on peut demander les deux.
 *
 * Mutations sous lesquelles chacun tombe — vérifiées une par une :
 *   - `set` sans republication            → « la carte, PUIS le miroir »
 *   - `delete` lisant le `socketId` APRÈS → « le retrait vide le sac »
 *   - `open` sans `closeSilently`         → « une reprise ne garde pas l'ancien terme »
 *   - `expireNow` sans sa garde           → « un partage déjà terminé est sauté »
 *   - `dispose` par un `clear` de la carte → « dispose vide les sacs par la porte »
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, afterEach } from '@jest/globals';
import { LiveLocationRegistry, type RegistrySession } from '../liveLocationRegistry';
import { readLiveLocationSessions } from '../../liveLocationDeviceRegistry';
import { sessionKey } from '../liveLocationBlockCut';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';

type FakeSocket = { readonly id: string; data?: unknown };

/**
 * Le monde minimal du registre : des sockets qui portent un sac, et une room
 * dont on relève les émissions. Rien d'autre n'est lu par l'unité.
 */
function world(now: Date) {
  const sockets = new Map<string, FakeSocket>();
  const emitted: Array<{ room: string; event: string; data: unknown }> = [];
  const io = {
    sockets: { sockets },
    to: (room: string) => ({
      emit: (event: string, data: unknown) => {
        emitted.push({ room, event, data });
      },
    }),
  };
  let clock = now;
  const registry = new LiveLocationRegistry<RegistrySession>({
    io: io as never,
    now: () => clock,
  });
  return {
    registry,
    emitted,
    carrier(id: string): FakeSocket {
      const socket: FakeSocket = { id };
      sockets.set(id, socket);
      return socket;
    },
    forget(id: string) {
      sockets.delete(id);
    },
    advance(to: Date) {
      clock = to;
    },
  };
}

const T0 = new Date('2026-12-14T23:00:00.000Z');

/**
 * La clé se DEMANDE au module qui la compose : elle porte la longueur du fil en
 * préfixe (`6:conv-1:user-1`), et une clé écrite à la main dans un témoin crée
 * une SECONDE entrée au lieu d'écrire celle que le registre tient — mesuré en
 * posant cette suite, où trois témoins passaient à côté de l'entrée visée.
 */
const KEY = sessionKey('conv-1', 'user-1');

function share(overrides: Partial<RegistrySession> = {}): RegistrySession {
  return {
    conversationId: 'conv-1',
    userId: 'user-1',
    username: 'alice',
    socketId: 'socket-1',
    latitude: 48.85,
    longitude: 2.35,
    durationMinutes: 60,
    startedAt: T0,
    expiresAt: new Date(T0.getTime() + 60 * 60 * 1000),
    ...overrides,
  };
}

describe('LiveLocationRegistry — la porte d’écriture', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('écrit la carte PUIS le miroir de la socket qui héberge le partage', () => {
    const w = world(T0);
    const carrier = w.carrier('socket-1');

    w.registry.set(KEY, share());

    expect(w.registry.get(KEY)?.username).toBe('alice');
    expect(readLiveLocationSessions(carrier).map(s => s.userId)).toEqual(['user-1']);
    w.registry.dispose();
  });

  it('vide le sac au retrait — le `socketId` se lit AVANT que l’entrée parte', () => {
    const w = world(T0);
    const carrier = w.carrier('socket-1');
    w.registry.set(KEY, share());

    w.registry.delete(KEY);

    expect(w.registry.get(KEY)).toBeUndefined();
    expect(readLiveLocationSessions(carrier)).toEqual([]);
    w.registry.dispose();
  });

  it('ne miroite QUE les partages de CETTE socket', () => {
    const w = world(T0);
    const mine = w.carrier('socket-1');
    const other = w.carrier('socket-2');

    w.registry.set(KEY, share());
    w.registry.set(sessionKey('conv-2', 'user-2'), share({ conversationId: 'conv-2', userId: 'user-2', socketId: 'socket-2' }));

    expect(readLiveLocationSessions(mine).map(s => s.userId)).toEqual(['user-1']);
    expect(readLiveLocationSessions(other).map(s => s.userId)).toEqual(['user-2']);
    w.registry.dispose();
  });

  it('une socket disparue n’a plus de sac à tenir — et le registre ne jette pas', () => {
    const w = world(T0);
    w.carrier('socket-1');
    w.registry.set(KEY, share());
    w.forget('socket-1');

    expect(() => w.registry.delete(KEY)).not.toThrow();
    w.registry.dispose();
  });

  it('une REPRISE ne garde pas l’ancien terme : la minuterie remplacée ne retire pas le nouveau partage', () => {
    jest.useFakeTimers();
    const w = world(T0);
    w.carrier('socket-1');

    // Un partage court, puis sa REPRISE par un partage long. Sans le
    // `closeSilently` d'`open`, le terme du premier survivrait et annoncerait la
    // fin du SECOND au bout d'une minute.
    w.registry.open(share({ expiresAt: new Date(T0.getTime() + 60_000) }));
    w.registry.open(share({ expiresAt: new Date(T0.getTime() + 3 * 60 * 60 * 1000) }));

    jest.advanceTimersByTime(90_000);

    expect(w.emitted.filter(e => e.event === SERVER_EVENTS.LOCATION_LIVE_STOPPED)).toEqual([]);
    expect(w.registry.get(KEY)).toBeDefined();
    w.registry.dispose();
  });

  it('au terme, annonce la fin à TOUTE la room et republie la projection filtrée', () => {
    jest.useFakeTimers();
    const w = world(T0);
    const carrier = w.carrier('socket-1');
    const expiresAt = new Date(T0.getTime() + 60_000);

    w.registry.open(share({ expiresAt }));
    w.advance(expiresAt);
    jest.advanceTimersByTime(60_000);

    expect(w.emitted).toEqual([
      {
        room: ROOMS.conversation('conv-1'),
        event: SERVER_EVENTS.LOCATION_LIVE_STOPPED,
        data: { conversationId: 'conv-1', userId: 'user-1', stoppedAt: expiresAt },
      },
    ]);
    // L'entrée SURVIT à son terme (elle fait taire les `live-update` d'après),
    // mais la projection ne porte QUE les vivants (#23855).
    expect(w.registry.get(KEY)).toBeDefined();
    expect(readLiveLocationSessions(carrier)).toEqual([]);
    w.registry.dispose();
  });

  it('`expireNow` avance le terme à MAINTENANT et diffuse le retrait', () => {
    jest.useFakeTimers();
    const w = world(T0);
    const carrier = w.carrier('socket-1');
    w.registry.open(share());

    const nowAtCut = new Date(T0.getTime() + 5 * 60 * 1000);
    w.advance(nowAtCut);
    w.registry.expireNow(KEY, share(), nowAtCut);

    expect(w.registry.get(KEY)?.expiresAt).toEqual(nowAtCut);
    expect(w.emitted.map(e => e.event)).toEqual([SERVER_EVENTS.LOCATION_LIVE_STOPPED]);
    expect(readLiveLocationSessions(carrier)).toEqual([]);
    w.registry.dispose();
  });

  it('un partage DÉJÀ terminé est sauté — rien n’annonce deux fois la même fin', () => {
    const w = world(T0);
    w.carrier('socket-1');
    const ended = share({ expiresAt: new Date(T0.getTime() - 1) });

    w.registry.expireNow(KEY, ended, T0);

    expect(w.emitted).toEqual([]);
    w.registry.dispose();
  });

  it('`dispose` désarme les minuteries ET vide les sacs PAR LA PORTE', () => {
    jest.useFakeTimers();
    const w = world(T0);
    const carrier = w.carrier('socket-1');
    w.registry.open(share({ expiresAt: new Date(T0.getTime() + 60_000) }));

    w.registry.dispose();

    expect(readLiveLocationSessions(carrier)).toEqual([]);
    expect(w.registry.sessions.size).toBe(0);

    // Et la minuterie est morte : passer le terme n'annonce plus rien.
    jest.advanceTimersByTime(120_000);
    expect(w.emitted).toEqual([]);
  });
});
