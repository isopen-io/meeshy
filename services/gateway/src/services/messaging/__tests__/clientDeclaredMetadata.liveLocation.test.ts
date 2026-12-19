/**
 * #24830 — un partage de position en direct laisse sa CARTE dans le fil : un
 * message de lieu (le point de départ) qui porte en plus `metadata.liveLocation`.
 * Le serveur écrit seul l'échéance, depuis SA propre horloge, et la borne à
 * huit heures comme `location:live-start` ; un ancien client, qui ne lit pas
 * ce bloc, voit une carte de lieu ordinaire.
 */
import { clientDeclaredMetadata } from '../clientDeclaredMetadata';
import { messageLiveLocationFromMetadata, MESSAGE_LIVE_LOCATION_MAX_MINUTES } from '../../location/messageLiveLocation';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const PLACE = { latitude: 48.85, longitude: 2.35 };

const declared = (input: Record<string, unknown>, endToEnd = false) =>
  clientDeclaredMetadata(input, { endToEnd, now: () => NOW });

describe('clientDeclaredMetadata — la carte d’une position en direct (#24830)', () => {
  it('range la durée demandée et l’échéance calculée par le serveur', () => {
    expect(declared({ location: PLACE, liveLocation: { durationMinutes: 60 } }).liveLocation).toEqual({
      durationMinutes: 60,
      startedAt: '2026-12-19T10:00:00.000Z',
      expiresAt: '2026-12-19T11:00:00.000Z',
    });
  });

  it('ignore toute échéance envoyée par le client', () => {
    const served = declared({
      location: PLACE,
      liveLocation: { durationMinutes: 15, expiresAt: '2030-01-01T00:00:00.000Z', startedAt: '2020-01-01T00:00:00.000Z' },
    }).liveLocation;
    expect(served?.expiresAt).toBe('2026-12-19T10:15:00.000Z');
    expect(served?.startedAt).toBe('2026-12-19T10:00:00.000Z');
  });

  it('borne la durée à huit heures', () => {
    expect(declared({ location: PLACE, liveLocation: { durationMinutes: 10_000 } }).liveLocation?.durationMinutes)
      .toBe(MESSAGE_LIVE_LOCATION_MAX_MINUTES);
    expect(MESSAGE_LIVE_LOCATION_MAX_MINUTES).toBe(480);
  });

  it('arrondit une durée fractionnaire à la minute', () => {
    expect(declared({ location: PLACE, liveLocation: { durationMinutes: 14.6 } }).liveLocation?.durationMinutes).toBe(15);
  });

  it.each([
    ['nulle', { durationMinutes: 0 }],
    ['négative', { durationMinutes: -5 }],
    ['absente', {}],
    ['non numérique', { durationMinutes: '60' }],
    ['non finie', { durationMinutes: Number.POSITIVE_INFINITY }],
    ['un tableau', [60]],
  ])('ne range rien d’une durée %s', (_label, liveLocation) => {
    expect(declared({ location: PLACE, liveLocation })).not.toHaveProperty('liveLocation');
  });

  it('ne range rien sans lieu : une carte en direct EST un lieu', () => {
    expect(declared({ liveLocation: { durationMinutes: 60 } })).toEqual({});
    expect(declared({ location: { latitude: 200, longitude: 0 }, liveLocation: { durationMinutes: 60 } })).toEqual({});
  });

  it('ne range rien en bout en bout : le lieu y est retenu, la carte avec lui', () => {
    const withheld: string[] = [];
    const out = clientDeclaredMetadata(
      { location: PLACE, liveLocation: { durationMinutes: 60 } },
      { endToEnd: true, now: () => NOW, onWithheld: (field) => withheld.push(field) },
    );
    expect(out).toEqual({});
    expect(withheld).toEqual(['location', 'liveLocation']);
  });

  it('laisse un message de lieu sans le champ exactement comme avant', () => {
    expect(declared({ location: PLACE })).toEqual({
      location: { latitude: 48.85, longitude: 2.35, name: null, address: null, category: null },
    });
  });
});

describe('messageLiveLocationFromMetadata — relire la carte rangée', () => {
  it('relit ce que le serveur a écrit', () => {
    const metadata = declared({ location: PLACE, liveLocation: { durationMinutes: 60 } });
    expect(messageLiveLocationFromMetadata(metadata)).toEqual(metadata.liveLocation);
  });

  it.each([
    ['absent', {}],
    ['nul', null],
    ['malformé', { liveLocation: { durationMinutes: 60 } }],
    ['à échéance illisible', { liveLocation: { durationMinutes: 60, startedAt: 'x', expiresAt: 'y' } }],
  ])('rend null pour un bloc %s', (_label, metadata) => {
    expect(messageLiveLocationFromMetadata(metadata)).toBeNull();
  });
});

describe('les trois portes d\'envoi laissent passer la demande jusqu\'au compositeur', () => {
  const body = { content: 'x', clientMessageId: 'cid_00000000-0000-4000-8000-000000000000', location: PLACE, liveLocation: { durationMinutes: 30 } };

  it.each([
    ['REST', () => require('../../../routes/conversations/messages-send').SendMessageBodySchema],
    ['socket', () => require('../../../validation/socket-event-schemas').SocketMessageSendSchema],
    ['socket avec pièces jointes', () => require('../../../validation/socket-event-schemas').SocketMessageSendWithAttachmentsSchema],
  ])('%s garde `liveLocation` (zod retire une clé non déclarée)', (_porte, schema) => {
    const parsed = schema().safeParse({ ...body, conversationId: '6af0bdf3a7ca0d49bb91c78e', attachmentIds: ['6af0bdf3a7ca0d49bb91c78f'] });
    expect(parsed.success).toBe(true);
    expect(parsed.data.liveLocation).toEqual({ durationMinutes: 30 });
  });
});
