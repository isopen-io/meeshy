/**
 * `message:new` dit si son lieu est fixe ou en direct (#26614) : sans sa fiche, un client ne peut pas le deviner.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { buildMessageNewPayload } from '../messageNewPayload';
import { makeContractMessage } from './helpers/message-new-parity-fixtures';

const PLACE = { latitude: 4.05, longitude: 9.7 };
const LIVE = { durationMinutes: 15, startedAt: '2026-12-27T10:00:00.000Z', expiresAt: '2026-12-27T10:15:00.000Z' };
const kindOf = (metadata: unknown): Record<string, unknown> => {
  const payload: Record<string, unknown> = buildMessageNewPayload(makeContractMessage({ metadata }), { conversationId: 'conv-1', translations: [], attachments: [], replyTo: undefined });
  return 'locationKind' in payload ? { locationKind: payload.locationKind } : {};
};

describe('message:new — la sorte du lieu', () => {
  it('un lieu seul est fixe', () => {
    expect(kindOf({ location: PLACE })).toEqual({ locationKind: 'fixed' });
  });

  it('un lieu suivi en direct l’est encore une fois fini, et même si sa fiche ne se lit pas', () => {
    expect(kindOf({ location: PLACE, liveLocation: LIVE })).toEqual({ locationKind: 'live' });
    expect(kindOf({ location: PLACE, liveLocation: { ...LIVE, expiresAt: '2020-01-01T00:00:00.000Z' } })).toEqual({ locationKind: 'live' });
    expect(kindOf({ location: PLACE, liveLocation: 'illisible' })).toEqual({ locationKind: 'live' });
  });

  it.each([['sans fiche', null], ['sans lieu', { trackingLinks: [] }], ['dont le lieu ne se lit pas', { location: { latitude: 400, longitude: 9 } }], ['dont seule la fiche en direct est là', { liveLocation: LIVE }]])(
    'un message %s n’en porte aucune clé',
    (_name, metadata) => expect(kindOf(metadata)).toEqual({}),
  );
});
