import { describe, expect, test } from 'bun:test';

import type { SocketClient } from '@/lib/net/socket';

import {
  answerBatteryCharge,
  askBatteryCharge,
  canReportBattery,
  decodeBatteryAskAnswered,
  decodeBatteryAsked,
  readOwnBattery,
} from './battery-ask';
import type { ApiResult, HttpRequest, HttpTransport } from './http';

/**
 * « TU AS LA CHARGE ? » (spec 2026-12-06 § 2) — la demande part avec MON niveau quand ce navigateur sait le dire, la
 * réponse exige le sien ; socket vivante d'abord, REST sinon ; chaque refus se dit par son nom.
 */

const PEER = '65a1b2c3d4e5f60718293a4b';
const ASK = '0123456789abcdef0123456789abcdef';
const OWN = { level: 64, charging: true, lowPower: false, measuredAt: '2026-12-06T10:00:00.000Z' } as const;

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

function socket(ack: (event: string, payload: unknown) => Promise<unknown>, connected = true) {
  const sent: { event: string; payload: unknown }[] = [];
  const client: SocketClient = {
    connected,
    connect: () => undefined,
    disconnect: () => undefined,
    on: () => undefined,
    off: () => undefined,
    emit: () => undefined,
    emitWithAck: (event, payload) => {
      sent.push({ event, payload });
      return ack(event, payload);
    },
  };
  return { client, sent };
}

describe('le niveau de ce navigateur', () => {
  test('getBattery résout : un relevé au format du contrat (entier 0..100, jamais d’économie d’énergie)', async () => {
    const report = await readOwnBattery({ getBattery: async () => ({ level: 0.636, charging: true }) }, () => new Date('2026-12-06T10:00:00.000Z'));
    expect(report).toEqual(OWN);
  });

  test('sans getBattery, ou s’il échoue : rien', async () => {
    expect(await readOwnBattery({})).toBeNull();
    expect(await readOwnBattery({ getBattery: () => Promise.reject(new Error('refusé')) })).toBeNull();
    expect(canReportBattery({})).toBe(false);
    expect(canReportBattery({ getBattery: async () => ({ level: 1, charging: false }) })).toBe(true);
  });
});

describe('demander « Tu as la charge ? »', () => {
  test('sur la socket vivante : battery:ask avec mon niveau, l’accusé décide', async () => {
    const { client, sent } = socket(async () => ({ success: true, data: { askId: ASK, askedAt: OWN.measuredAt } }));
    const { deps, calls } = transport({ ok: true, data: {} });
    expect(await askBatteryCharge({ deps, socket: client, userId: PEER, own: OWN })).toBe('sent');
    expect(sent).toEqual([{ event: 'battery:ask', payload: { userId: PEER, own: OWN } }]);
    expect(calls).toHaveLength(0);
  });

  test('sans niveau connu, la demande part sans `own`', async () => {
    const { client, sent } = socket(async () => ({ success: true }));
    await askBatteryCharge({ deps: transport({ ok: true, data: {} }).deps, socket: client, userId: PEER, own: null });
    expect(sent[0]?.payload).toEqual({ userId: PEER });
  });

  test('chaque refus de l’accusé se dit par son nom', async () => {
    const refusedWith = async (code: string) =>
      askBatteryCharge({ deps: transport({ ok: true, data: {} }).deps, socket: socket(async () => ({ success: false, code })).client, userId: PEER, own: null });
    expect(await refusedWith('BATTERY_PULL_TOO_SOON')).toBe('too-soon');
    expect(await refusedWith('BATTERY_PULL_FORBIDDEN')).toBe('forbidden');
    expect(await refusedWith('BATTERY_RATE_LIMITED')).toBe('rate-limited');
    expect(await refusedWith('BATTERY_UNAVAILABLE')).toBe('failed');
  });

  test('un accusé qui ne vient pas est un échec, pas un envoi', async () => {
    const { client } = socket(() => Promise.reject(new Error('timeout')));
    expect(await askBatteryCharge({ deps: transport({ ok: true, data: {} }).deps, socket: client, userId: PEER, own: null })).toBe('failed');
  });

  test('sans socket connectée : POST /relations/:userId/battery/ask', async () => {
    const { deps, calls } = transport({ ok: true, data: {} });
    const { client, sent } = socket(async () => ({ success: true }), false);
    expect(await askBatteryCharge({ deps, socket: client, userId: PEER, own: OWN })).toBe('sent');
    expect(sent).toHaveLength(0);
    expect(calls[0]).toMatchObject({ method: 'POST', path: `/api/v1/relations/${PEER}/battery/ask`, body: { own: OWN } });
  });

  test('REST : trop tôt, interdit, hors ligne', async () => {
    const via = (reply: ApiResult<unknown>) => askBatteryCharge({ deps: transport(reply).deps, socket: null, userId: PEER, own: null });
    expect(await via({ ok: false, status: 429, error: 'x', code: 'BATTERY_PULL_TOO_SOON' })).toBe('too-soon');
    expect(await via({ ok: false, status: 403, error: 'x', code: 'BATTERY_PULL_FORBIDDEN' })).toBe('forbidden');
    expect(await via({ ok: false, status: 0, error: 'x' })).toBe('offline');
  });
});

describe('répondre Oui ou Non', () => {
  test('sur la socket : battery:ask-answer porte la réponse et mon relevé', async () => {
    const { client, sent } = socket(async () => ({ success: true, data: { answeredAt: OWN.measuredAt } }));
    expect(await answerBatteryCharge({ deps: transport({ ok: true, data: {} }).deps, socket: client, askId: ASK, answer: 'no', report: OWN })).toBe('answered');
    expect(sent).toEqual([{ event: 'battery:ask-answer', payload: { askId: ASK, answer: 'no', report: OWN } }]);
  });

  test('une demande expirée ou déjà répondue est « partie »', async () => {
    const { client } = socket(async () => ({ success: false, code: 'BATTERY_ASK_GONE' }));
    expect(await answerBatteryCharge({ deps: transport({ ok: true, data: {} }).deps, socket: client, askId: ASK, answer: 'yes', report: OWN })).toBe('gone');
  });

  test('REST : POST /relations/battery/asks/:askId/answer', async () => {
    const { deps, calls } = transport({ ok: true, data: {} });
    expect(await answerBatteryCharge({ deps, socket: null, askId: ASK, answer: 'yes', report: OWN })).toBe('answered');
    expect(calls[0]).toMatchObject({ method: 'POST', path: `/api/v1/relations/battery/asks/${ASK}/answer`, body: { answer: 'yes', report: OWN } });
  });
});

describe('les événements reçus', () => {
  const asked = { askId: ASK, askedAt: OWN.measuredAt, asker: { id: PEER, username: 'ada', displayName: 'Ada', avatar: null }, askerBattery: { level: 30, charging: false, measuredAt: OWN.measuredAt } };

  test('battery:asked : le demandeur et son niveau', () => {
    expect(decodeBatteryAsked(asked)).toEqual(asked);
    expect(decodeBatteryAsked({ ...asked, askerBattery: null })?.askerBattery).toBeNull();
  });

  test('battery:asked illisible : rien', () => {
    expect(decodeBatteryAsked({ ...asked, askId: 'court' })).toBeNull();
    expect(decodeBatteryAsked({ ...asked, asker: null })).toBeNull();
  });

  test('battery:ask-answered : la réponse et le niveau ; une réponse inconnue est rejetée', () => {
    const answered = { askId: ASK, userId: PEER, answer: 'yes', battery: { level: 80, charging: false, measuredAt: OWN.measuredAt }, answeredAt: OWN.measuredAt };
    expect(decodeBatteryAskAnswered(answered)).toEqual(answered);
    expect(decodeBatteryAskAnswered({ ...answered, answer: 'maybe' })).toBeNull();
    expect(decodeBatteryAskAnswered({ ...answered, battery: { level: 101, charging: false, measuredAt: OWN.measuredAt } })).toBeNull();
  });
});
