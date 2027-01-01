import { describe, it, expect } from 'vitest';
import { SERVER_EVENTS } from '../types/socketio-events';
import { SHARED_LOCATION_SERVER_EVENTS } from '../types/socketio-events/shared-location-event-names';
import { NOW_PLAYING_SERVER_EVENTS } from '../types/socketio-events/now-playing-event-names';

/**
 * #14685 — l'événement NEUTRE « partage du Sang terminé » : un seul nom de fil,
 * `blood:share-ended`, distinct des fins déjà émises (`location:share-ended`,
 * `now-playing:cleared`) dont la cause se lit. Les trois causes — retrait d'un
 * consentement, expiration d'un partage à durée, sortie du Sang — sont
 * indiscernables sur le fil : la charge ne porte que `userId`, sans raison.
 */
describe('#14685 — le contrat de `blood:share-ended`', () => {
  it('le nom vit dans les événements serveur du partage de position', () => {
    expect(SHARED_LOCATION_SERVER_EVENTS.BLOOD_SHARE_ENDED).toBe('blood:share-ended');
  });

  it('il remonte dans `SERVER_EVENTS`, la carte que les émetteurs consultent', () => {
    expect(SERVER_EVENTS.BLOOD_SHARE_ENDED).toBe('blood:share-ended');
  });

  it('il suit la convention `entité:action` du contrat', () => {
    expect(SHARED_LOCATION_SERVER_EVENTS.BLOOD_SHARE_ENDED).toMatch(/^[a-z]+:[a-z-]+$/);
  });

  it('il est distinct des fins déjà émises : aucune cause ne se lit au nom', () => {
    expect(SHARED_LOCATION_SERVER_EVENTS.BLOOD_SHARE_ENDED).toBeDefined();
    expect(SHARED_LOCATION_SERVER_EVENTS.BLOOD_SHARE_ENDED).not.toBe(SHARED_LOCATION_SERVER_EVENTS.SHARED_LOCATION_ENDED);
    expect(SHARED_LOCATION_SERVER_EVENTS.BLOOD_SHARE_ENDED).not.toBe(NOW_PLAYING_SERVER_EVENTS.NOW_PLAYING_CLEARED);
  });
});
