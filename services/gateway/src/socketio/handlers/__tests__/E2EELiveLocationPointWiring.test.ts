/**
 * Le canal des points de position chiffrés est BRANCHÉ (#24660) : la connexion
 * d'un appareil écoute `e2ee:send-live-location-point` — sans quoi
 * `GET /e2ee/relay-features` annoncerait un canal dont la socket perdrait chaque
 * point en silence — et un point remis part vers la room de la GÉNÉRATION
 * destinataire, sous son nom, jamais vers la room de compte, que rejoignent
 * aussi les sessions sans appareil et les générations non capables.
 */
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { E2EELiveLocationPointServed } from '@meeshy/shared/types/e2ee-live-location-relay';
import { listenE2EEDeviceChannels } from '../E2EEDeviceChannels';
import { deviceRoomOf } from '../../../services/e2ee/device-room';
import { deliverLiveLocationPoints, setE2EEEnvelopeIOProvider } from '../../../services/e2ee/envelope-delivery';
import { SEALED_POINT } from '../../../services/e2ee/__tests__/sealed-point-fixture';

const BOB = 'b2'.repeat(12);

describe('le canal des points de position chiffrés est branché', () => {
  afterEach(() => setE2EEEnvelopeIOProvider(() => null));

  it("la connexion d'un appareil écoute l'envoi d'un point", () => {
    const listened: string[] = [];
    const socket = { id: 'socket-1', data: {}, on: (event: string) => listened.push(event) };

    listenE2EEDeviceChannels(socket as never, { prisma: {} as never, socketToUser: new Map(), connectedUsers: new Map() });

    expect(listened).toContain(CLIENT_EVENTS.E2EE_SEND_LIVE_LOCATION_POINT);
  });

  it('un point part vers la room de la génération destinataire, sous son nom', () => {
    const emitted: [string, string, unknown][] = [];
    setE2EEEnvelopeIOProvider(
      () =>
        ({
          to: (room: string) => ({ emit: (event: string, data: unknown) => emitted.push([room, event, data]) }),
          in: () => ({ fetchSockets: async () => [] }),
        }) as never,
    );
    const recipient = { userId: BOB, deviceId: 1, registrationId: 201 };
    const point: E2EELiveLocationPointServed = {
      conversationId: 'f6'.repeat(12),
      senderUserId: 'a1'.repeat(12),
      senderDeviceId: 1,
      body: SEALED_POINT,
      relayedAt: '2026-12-19T12:00:00.000Z',
    };

    deliverLiveLocationPoints([{ recipient, point }]);

    expect(emitted).toEqual([[deviceRoomOf(recipient), SERVER_EVENTS.E2EE_LIVE_LOCATION_POINT, point]]);
  });
});
