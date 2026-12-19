import { describe, expect, test } from 'bun:test';

import { SOS_ACK_KINDS, SOS_ENDED_REASONS, SOS_VIAS } from '@meeshy/shared/types/sos';

import {
  SOS_ACK_KINDS_WEB,
  SOS_ENDED_REASONS_WEB,
  SOS_VIAS_WEB,
  ackSos,
  decodeSosAckReceived,
  decodeSosEmergencyNumberDue,
  decodeSosEnded,
  decodeSosOwnState,
  decodeSosStarted,
  decodeSosState,
  loadOwnSos,
  loadSosSnapshot,
} from './sos';
import type { ApiResult, HttpRequest, HttpTransport } from './http';

/**
 * LE SOS DE MES SANGS, TEL QUE LA PASSERELLE LE SERT (#14148, #21115) — un décodeur qui ne garde que les champs du
 * contrat (l'état du lecteur, `sos:started` / `sos:updated` / `sos:ended`, et ce que la personne en SOS reçoit :
 * `sos:ack-received`, `sos:emergency-number-due`, `GET /me/sos`), tolère une position, une batterie, un chemin ou une
 * raison illisibles sans perdre l'état, et un port REST pour le rattrapage et l'accusé.
 */

const EMITTER = '65a1b2c3d4e5f60718293a4b';
const READER = 'b'.repeat(24);
const STARTED = '2026-12-05T10:00:00.000Z';
const EXPIRES = '2026-12-05T11:00:00.000Z';
const POSITION = { latitude: 48.8566, longitude: 2.3522, accuracy: 25, recordedAt: '2026-12-05T10:00:30.000Z' };
const BATTERY = { level: 12, charging: false };

const served = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  userId: EMITTER,
  startedAt: STARTED,
  expiresAt: EXPIRES,
  discreet: false,
  via: 'blood',
  seenCount: 0,
  comingCount: 0,
  myAck: null,
  escalated: false,
  ...overrides,
});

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
  test('les raisons de `sos:ended`, les accusés, les chemins', () => {
    expect(SOS_ENDED_REASONS_WEB).toEqual(SOS_ENDED_REASONS);
    expect(SOS_ACK_KINDS_WEB).toEqual(SOS_ACK_KINDS);
    expect(SOS_VIAS_WEB).toEqual(SOS_VIAS);
  });
});

describe('decodeSosState', () => {
  test('garde les champs du contrat, la position et la batterie quand elles sont servies', () => {
    expect(decodeSosState(served())).toEqual(served());
    expect(decodeSosState(served({ position: POSITION, battery: BATTERY, discreet: true, via: 'escalation', seenCount: 2, comingCount: 1, myAck: 'coming', escalated: true }))).toEqual(
      served({ position: POSITION, battery: BATTERY, discreet: true, via: 'escalation', seenCount: 2, comingCount: 1, myAck: 'coming', escalated: true }),
    );
  });

  test('une position, une batterie, un chemin ou un accusé illisibles se taisent, l’état reste lu', () => {
    expect(
      decodeSosState(served({ position: { latitude: 200, longitude: 2, recordedAt: STARTED }, battery: { level: 'plein', charging: false }, via: 'pigeon', myAck: 'maybe', discreet: 'oui' })),
    ).toEqual(served());
  });

  test('un instant illisible, une personne absente ou un compte illisible : rien', () => {
    expect(decodeSosState(served({ startedAt: 'tout à l’heure' }))).toBeNull();
    expect(decodeSosState(served({ expiresAt: undefined }))).toBeNull();
    expect(decodeSosState(served({ userId: '' }))).toBeNull();
    expect(decodeSosState(served({ seenCount: -1 }))).toBeNull();
    expect(decodeSosState(served({ comingCount: 1.5 }))).toBeNull();
    expect(decodeSosState(null)).toBeNull();
  });

  test('un champ en trop ne traverse pas : l’identité des autres lecteurs n’entre jamais', () => {
    const decoded = decodeSosState(served({ acks: [{ userId: READER, kind: 'seen', at: STARTED }], position: { ...POSITION, address: '1 rue' } }));
    expect(decoded !== null && 'acks' in decoded).toBe(false);
    expect(decoded?.position !== undefined && 'address' in decoded.position).toBe(false);
  });
});

describe('les événements du lecteur', () => {
  test('`sos:started` / `sos:updated` portent l’état de la personne nommée, et lui seul', () => {
    expect(decodeSosStarted({ userId: EMITTER, state: served() })).toEqual({ userId: EMITTER, state: served() });
    expect(decodeSosStarted({ userId: READER, state: served() })).toBeNull();
    expect(decodeSosStarted({ userId: EMITTER, state: served({ startedAt: 'x' }) })).toBeNull();
  });

  test('`sos:ended` nomme la personne et sa raison ; une raison inconnue vaut `withdrawn`', () => {
    expect(decodeSosEnded({ userId: EMITTER, reason: 'ended' })).toEqual({ userId: EMITTER, reason: 'ended' });
    expect(decodeSosEnded({ userId: EMITTER, reason: 'raptured' })).toEqual({ userId: EMITTER, reason: 'withdrawn' });
    expect(decodeSosEnded({ userId: EMITTER })).toEqual({ userId: EMITTER, reason: 'withdrawn' });
    expect(decodeSosEnded({})).toBeNull();
  });
});

describe('ce que la personne en SOS reçoit', () => {
  test('`sos:ack-received` nomme qui a accusé, et comment ; un genre inconnu est ignoré', () => {
    expect(decodeSosAckReceived({ userId: READER, kind: 'coming', at: STARTED })).toEqual({ userId: READER, kind: 'coming', at: STARTED });
    expect(decodeSosAckReceived({ userId: READER, kind: 'waved', at: STARTED })).toBeNull();
    expect(decodeSosAckReceived({ userId: READER, kind: 'seen' })).toBeNull();
  });

  test('`sos:emergency-number-due` porte son instant', () => {
    expect(decodeSosEmergencyNumberDue({ at: STARTED })).toEqual({ at: STARTED });
    expect(decodeSosEmergencyNumberDue({ at: 'bientôt' })).toBeNull();
  });

  test('l’état propre garde qui a vu, et l’instant du numéro d’urgence', () => {
    const own = { startedAt: STARTED, expiresAt: EXPIRES, discreet: true, acks: [{ userId: READER, kind: 'seen', at: STARTED }, { userId: 'c'.repeat(24), kind: 'waved', at: STARTED }], escalated: false, emergencyNumberDueAt: EXPIRES, secret: 1 };
    expect(decodeSosOwnState(own)).toEqual({ startedAt: STARTED, expiresAt: EXPIRES, discreet: true, acks: [{ userId: READER, kind: 'seen', at: STARTED }], escalated: false, emergencyNumberDueAt: EXPIRES });
    expect(decodeSosOwnState({ ...own, emergencyNumberDueAt: null })?.emergencyNumberDueAt).toBeNull();
    expect(decodeSosOwnState({ ...own, startedAt: 'x' })).toBeNull();
  });
});

describe('le rattrapage', () => {
  test('`GET /relations/sos` rend les états lisibles, et eux seuls', async () => {
    const { deps, calls } = transport({ ok: true, data: { items: [served(), served({ startedAt: 'jamais' })] } });
    const result = await loadSosSnapshot(deps);
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/api/v1/relations/sos' });
    expect(result.ok && result.data).toEqual([served()]);
  });

  test('un échec reste un échec : le cache n’est pas vidé faute de réseau', async () => {
    const { deps } = transport({ ok: false, status: 0, error: 'x' });
    expect((await loadSosSnapshot(deps)).ok).toBe(false);
  });

  test('`GET /me/sos` rend mon état, ou nul hors SOS', async () => {
    const { deps, calls } = transport({ ok: true, data: { state: null } });
    const result = await loadOwnSos(deps);
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/api/v1/me/sos' });
    expect(result.ok && result.data).toBeNull();
  });
});

describe('l’accusé', () => {
  test('part en `{ kind }` strict vers la personne nommée', async () => {
    const { deps, calls } = transport({ ok: true, data: { recorded: true } });
    const result = await ackSos(deps, EMITTER, 'coming');
    expect(calls[0]).toMatchObject({ method: 'POST', path: `/api/v1/relations/${EMITTER}/sos/ack`, body: { kind: 'coming' } });
    expect(result.ok && result.data).toEqual({ recorded: true });
  });

  test('un SOS qui ne m’est plus servi rend l’échec du serveur', async () => {
    const { deps } = transport({ ok: false, status: 404, error: 'introuvable' });
    expect((await ackSos(deps, EMITTER, 'seen')).ok).toBe(false);
  });
});
