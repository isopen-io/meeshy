import { describe, expect, test } from 'bun:test';

import { LOCAL_TIME_ANNOUNCEMENT_KINDS } from '@meeshy/shared/types/local-time';

import type { ApiResult, HttpRequest, HttpTransport } from './http';
import {
  LOCAL_TIME_ANNOUNCEMENT_KINDS_WEB,
  decodeLocalTimeCleared,
  decodeLocalTimeState,
  decodeLocalTimeUpdated,
  loadLocalTimeEmitterSettings,
  loadLocalTimeSnapshot,
  reportDeviceTimeZone,
  saveLocalTimeEmitterSettings,
} from './local-time';

/**
 * L'HEURE LOCALE D'UN AMI, TELLE QUE LA PASSERELLE LA SERT (#18739, TEL-03) — un décodeur qui ne garde que `userId` et
 * un fuseau IANA RECONNU (rangé sous sa forme canonique), une annonce de genre inconnu qui s'ignore sans perdre
 * l'état, et le rapport du fuseau de ce navigateur, `PUT /me/device/time-zone`.
 */

const EMITTER = '65a1b2c3d4e5f60718293a4b';

function transport(reply: ApiResult<unknown>) {
  const calls: HttpRequest[] = [];
  const port = {
    request: async <T,>(request: HttpRequest) => {
      calls.push(request);
      return reply as ApiResult<T>;
    },
  } as unknown as HttpTransport;
  return { deps: { source: 'gateway' as const, transport: port }, calls };
}

describe('les valeurs écrites en littéral sont celles du contrat', () => {
  test('genres d’annonce', () => {
    expect(LOCAL_TIME_ANNOUNCEMENT_KINDS_WEB).toEqual(LOCAL_TIME_ANNOUNCEMENT_KINDS);
  });
});

describe('decodeLocalTimeState', () => {
  test('garde l’identifiant et le fuseau, et rien d’autre', () => {
    expect(decodeLocalTimeState({ userId: EMITTER, timeZone: 'Asia/Tokyo', city: 'Shibuya', lat: 35.6 })).toEqual({ userId: EMITTER, timeZone: 'Asia/Tokyo' });
  });

  test('un fuseau inconnu, vide ou absent est refusé', () => {
    expect(decodeLocalTimeState({ userId: EMITTER, timeZone: 'Mars/Olympus' })).toBeNull();
    expect(decodeLocalTimeState({ userId: EMITTER, timeZone: '' })).toBeNull();
    expect(decodeLocalTimeState({ userId: EMITTER })).toBeNull();
    expect(decodeLocalTimeState({ timeZone: 'Asia/Tokyo' })).toBeNull();
    expect(decodeLocalTimeState('x')).toBeNull();
  });
});

describe('decodeLocalTimeUpdated / decodeLocalTimeCleared', () => {
  test('un changement annoncé garde son annonce', () => {
    const at = '2026-11-30T08:00:00.000Z';
    expect(decodeLocalTimeUpdated({ userId: EMITTER, state: { userId: EMITTER, timeZone: 'Asia/Tokyo' }, announcement: { kind: 'changed', at } })).toEqual({
      userId: EMITTER,
      state: { userId: EMITTER, timeZone: 'Asia/Tokyo' },
      announcement: { kind: 'changed', at },
    });
  });

  test('une annonce d’un genre inconnu s’ignore, l’état reste', () => {
    expect(decodeLocalTimeUpdated({ userId: EMITTER, state: { userId: EMITTER, timeZone: 'Asia/Tokyo' }, announcement: { kind: 'teleported', at: '2026-11-30T08:00:00.000Z' } })).toEqual({
      userId: EMITTER,
      state: { userId: EMITTER, timeZone: 'Asia/Tokyo' },
    });
  });

  test('un état d’une autre personne que l’émetteur est refusé', () => {
    expect(decodeLocalTimeUpdated({ userId: EMITTER, state: { userId: 'b'.repeat(24), timeZone: 'Asia/Tokyo' } })).toBeNull();
  });

  test('l’effacement ne garde que l’identifiant', () => {
    expect(decodeLocalTimeCleared({ userId: EMITTER, extra: 1 })).toEqual({ userId: EMITTER });
    expect(decodeLocalTimeCleared({})).toBeNull();
  });
});

describe('le rattrapage, `GET /relations/local-times`', () => {
  test('lit les entrées servies, écarte les illisibles', async () => {
    const { deps, calls } = transport({ ok: true, data: { items: [{ userId: EMITTER, timeZone: 'Asia/Tokyo' }, { userId: EMITTER, timeZone: 'nulle part' }] } });
    expect(await loadLocalTimeSnapshot(deps)).toEqual({ ok: true, data: [{ userId: EMITTER, timeZone: 'Asia/Tokyo' }] });
    expect(calls.map((call) => [call.method, call.path])).toEqual([['GET', '/api/v1/relations/local-times']]);
  });
});

describe('le rapport du fuseau, `PUT /me/device/time-zone`', () => {
  test('envoie le fuseau, et rend sa forme canonique', async () => {
    const { deps, calls } = transport({ ok: true, data: { timeZone: 'Asia/Tokyo' } });
    expect(await reportDeviceTimeZone(deps, 'Asia/Tokyo')).toEqual({ ok: true, data: { timeZone: 'Asia/Tokyo' } });
    expect(calls.map((call) => [call.method, call.path, call.body])).toEqual([['PUT', '/api/v1/me/device/time-zone', { timeZone: 'Asia/Tokyo' }]]);
  });

  test('un refus remonte tel quel', async () => {
    const { deps } = transport({ ok: false, status: 400, error: 'Fuseau inconnu' });
    expect((await reportDeviceTimeZone(deps, 'Asia/Tokyo')).ok).toBe(false);
  });
});

describe('le réglage global de l’émetteur', () => {
  test('actif par défaut : un champ absent ne le coupe pas', async () => {
    const { deps, calls } = transport({ ok: true, data: {} });
    expect(await loadLocalTimeEmitterSettings(deps)).toEqual({ ok: true, data: { sharingEnabled: true } });
    expect(calls[0]?.path).toBe('/api/v1/me/device/time-zone/settings');
  });

  test('le couper part au serveur', async () => {
    const { deps, calls } = transport({ ok: true, data: { sharingEnabled: false } });
    expect(await saveLocalTimeEmitterSettings(deps, false)).toEqual({ ok: true, data: { sharingEnabled: false } });
    expect(calls.map((call) => [call.method, call.path, call.body])).toEqual([['PUT', '/api/v1/me/device/time-zone/settings', { sharingEnabled: false }]]);
  });
});
