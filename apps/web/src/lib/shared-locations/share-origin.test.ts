import { SHARED_LOCATION_REQUEST_NOTIFICATION_TYPES } from '@meeshy/shared/types/shared-location-constants';
import { describe, expect, test } from 'bun:test';

import { notificationTarget, pushTapTarget } from '@/lib/notifications/target';
import type { NotificationRecord } from '@/lib/notifications/record';

import { SHARE_ORIGIN_PARAM, SHARE_ORIGIN_REQUEST, shareOriginOf } from './share-origin';

/**
 * **RÉPONDRE À UNE DEMANDE DE POSITION** (#24087) : la notification d'une demande (« Tu es où ? », « Redemander »,
 * « Demander à prolonger ») ouvre la fiche du demandeur en disant d'où l'on vient, et la feuille de partage s'y
 * ouvre sur la position exacte. Hors de ce chemin, l'origine est spontanée.
 */
describe('l’origine d’un partage se lit dans l’adresse', () => {
  test('sans paramètre : spontané', () => {
    expect(shareOriginOf(new URLSearchParams(''))).toBe('spontaneous');
  });

  test('`?share=request` : réponse à une demande', () => {
    expect(shareOriginOf(new URLSearchParams(`${SHARE_ORIGIN_PARAM}=${SHARE_ORIGIN_REQUEST}`))).toBe('request');
  });

  test('une valeur inconnue reste spontanée', () => {
    expect(shareOriginOf(new URLSearchParams(`${SHARE_ORIGIN_PARAM}=exact`))).toBe('spontaneous');
  });
});

const record = (type: string): NotificationRecord =>
  ({
    id: 'n1',
    type,
    actor: { id: 'u-ada', username: 'ada', displayName: 'Ada', avatar: null },
    context: {},
    metadata: {},
    state: { isRead: false },
  }) as unknown as NotificationRecord;

describe('la notification d’une demande ouvre la fiche du demandeur, origine comprise', () => {
  for (const type of SHARED_LOCATION_REQUEST_NOTIFICATION_TYPES) {
    test(`${type} : la cloche`, () => {
      expect(notificationTarget(record(type))).toEqual({ route: 'userProfile', params: { username: 'ada' }, search: { share: 'request' } });
    });

    test(`${type} : le tap d’une bannière`, () => {
      expect(pushTapTarget({ type, senderUsername: 'ada' })).toEqual({ route: 'userProfile', params: { username: 'ada' }, search: { share: 'request' } });
    });
  }

  test('une autre annonce de personne garde sa fiche sans origine', () => {
    expect(pushTapTarget({ type: 'contact_joined', senderUsername: 'ada' })).toEqual({ route: 'userProfile', params: { username: 'ada' } });
  });

  test('la réponse reçue par le demandeur n’est pas une demande', () => {
    expect(pushTapTarget({ type: 'location_ask_answered', senderUsername: 'ada' })).toEqual({ route: 'notifications' });
  });
});
