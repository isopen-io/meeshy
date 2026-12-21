/**
 * « TU AS LA CHARGE ? » — une demande VISIBLE : le demandeur est nommé et joint son niveau ;
 * OUI ou NON envoie le niveau du destinataire UNE fois ; fermer la notification n'envoie rien.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { BATTERY_ASK_TTL_SECONDS, BATTERY_ERROR_CODES, type BatteryAskedEventData } from '@meeshy/shared/types/battery';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { answerBatteryAsk, requestBatteryAsk, type BatteryAskDeps, type BatteryAskNotice } from '../../../../services/battery/batteryAsk';
import { ADULT_BIRTH, messagingWorld, table } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from './batteryWorld';

const CIBLE = '6500000000000000000000e1';
const SANG = '6500000000000000000000b1';
const PROCHE = '6500000000000000000000c1';
const SANG_EXCLU = '6500000000000000000000b2';
const T0 = Date.parse('2026-12-06T18:00:00.000Z');
const at = (ms: number) => new Date(ms).toISOString();
const report = (level: number, charging = false) => ({ level, charging, lowPower: false, measuredAt: at(T0) });

function monde() {
  const world = messagingWorld({
    links: [[CIBLE, SANG, 'BLOOD'], [CIBLE, PROCHE, 'CLOSE'], [CIBLE, SANG_EXCLU, 'BLOOD']],
    users: [CIBLE, SANG, PROCHE, SANG_EXCLU].map((id) => ({ id, birthDate: ADULT_BIRTH, role: 'USER', username: `u${id.slice(-2)}`, displayName: id === SANG ? 'Awa' : null, avatar: null })),
  });
  const emissions: Array<{ room: string; event: string; data: unknown }> = [];
  const notices: BatteryAskNotice[] = [];
  const deps: BatteryAskDeps = {
    prisma: { ...world.prisma, relationFeatureSetting: table([{ ownerId: CIBLE, otherId: SANG_EXCLU, batteryShared: false }]) } as unknown as PrismaClient,
    cache: batteryCacheInMemory(),
    io: { to: (room: string) => ({ emit: (event: string, data: unknown) => emissions.push({ room, event, data }) }) } as unknown as BatteryAskDeps['io'],
    now: () => T0,
    notify: async (notice) => {
      notices.push(notice);
    },
  };
  return { deps, emissions, notices };
}

async function demander(m: ReturnType<typeof monde>) {
  const ack = await requestBatteryAsk(m.deps, { askerId: SANG, payload: { userId: CIBLE, own: report(42, true) } });
  if (!ack.success) throw new Error(ack.code);
  return ack.data.askId;
}

describe('battery:ask — la demande', () => {
  it('nomme le demandeur et pose SON niveau, sur les sockets et dans la notification du destinataire', async () => {
    const m = monde();
    const askId = await demander(m);

    expect(askId).toMatch(/^[0-9a-f]{32}$/);
    expect(m.emissions).toHaveLength(1);
    const asked = m.emissions[0]!;
    expect(asked.room).toBe(ROOMS.user(CIBLE));
    expect(asked.event).toBe(SERVER_EVENTS.BATTERY_ASKED);
    expect(asked.data as BatteryAskedEventData).toMatchObject({
      askId,
      asker: { id: SANG, displayName: 'Awa' },
      askerBattery: { level: 42, charging: true },
    });
    expect(m.notices).toEqual([expect.objectContaining({ kind: 'ask', recipientId: CIBLE, askId, askerBattery: expect.objectContaining({ level: 42 }) })]);
  });

  it('part sans niveau quand le demandeur n’en joint pas', async () => {
    const m = monde();
    await requestBatteryAsk(m.deps, { askerId: SANG, payload: { userId: CIBLE } });
    expect((m.emissions[0]!.data as BatteryAskedEventData).askerBattery).toBeNull();
  });

  it('même loi et même cadence que le relevé : Sang seulement, une fois toutes les 5 min', async () => {
    const m = monde();
    expect(await requestBatteryAsk(m.deps, { askerId: PROCHE, payload: { userId: CIBLE } })).toMatchObject({ code: BATTERY_ERROR_CODES.PULL_FORBIDDEN });
    expect(await requestBatteryAsk(m.deps, { askerId: CIBLE, payload: { userId: CIBLE } })).toMatchObject({ code: BATTERY_ERROR_CODES.PULL_FORBIDDEN });
    await demander(m);
    expect(await requestBatteryAsk(m.deps, { askerId: SANG, payload: { userId: CIBLE } })).toMatchObject({ code: BATTERY_ERROR_CODES.PULL_TOO_SOON });
  });

  it('un Sang exclu reçoit un accusé de même forme, mais rien n’atteint le destinataire', async () => {
    const m = monde();
    const ack = await requestBatteryAsk(m.deps, { askerId: SANG_EXCLU, payload: { userId: CIBLE, own: report(10) } });
    expect(ack).toMatchObject({ success: true, data: { askId: expect.stringMatching(/^[0-9a-f]{32}$/) } });
    expect(m.emissions).toEqual([]);
    expect(m.notices).toEqual([]);
  });
});

describe('battery:ask-answer — la réponse', () => {
  it.each(['yes', 'no'] as const)('« %s » envoie le niveau du destinataire au demandeur, une fois', async (answer) => {
    const m = monde();
    const askId = await demander(m);

    const ack = await answerBatteryAsk(m.deps, { answererId: CIBLE, payload: { askId, answer, report: report(64) } });

    expect(ack).toEqual({ success: true, data: { answeredAt: at(T0) } });
    const answered = m.emissions.at(-1)!;
    expect(answered).toEqual({
      room: ROOMS.user(SANG),
      event: SERVER_EVENTS.BATTERY_ASK_ANSWERED,
      data: { askId, userId: CIBLE, answer, battery: { level: 64, charging: false, measuredAt: at(T0) }, answeredAt: at(T0) },
    });
    expect(m.notices.at(-1)).toMatchObject({ kind: 'answer', recipientId: SANG, answer });
    expect(await answerBatteryAsk(m.deps, { answererId: CIBLE, payload: { askId, answer, report: report(60) } })).toMatchObject({ code: BATTERY_ERROR_CODES.ASK_GONE });
  });

  it('personne d’autre que le destinataire ne peut répondre', async () => {
    const m = monde();
    const askId = await demander(m);
    expect(await answerBatteryAsk(m.deps, { answererId: PROCHE, payload: { askId, answer: 'yes', report: report(50) } })).toMatchObject({ code: BATTERY_ERROR_CODES.ASK_GONE });
    expect(m.emissions.filter((e) => e.event === SERVER_EVENTS.BATTERY_ASK_ANSWERED)).toEqual([]);
  });

  it('fermer la notification n’envoie rien : sans réponse, la demande expire', async () => {
    const m = monde();
    const askId = await demander(m);
    const cache = m.deps.cache as unknown as { entries: Map<string, { ttl?: number }> };
    expect(cache.entries.get(`battery:ask:${askId}`)?.ttl).toBe(BATTERY_ASK_TTL_SECONDS);
    cache.entries.delete(`battery:ask:${askId}`);
    expect(m.emissions.filter((e) => e.event === SERVER_EVENTS.BATTERY_ASK_ANSWERED)).toEqual([]);
    expect(await answerBatteryAsk(m.deps, { answererId: CIBLE, payload: { askId, answer: 'yes', report: report(50) } })).toMatchObject({ code: BATTERY_ERROR_CODES.ASK_GONE });
  });

  it('une demande d’un Sang exclu n’existe pas : on ne peut pas y répondre', async () => {
    const m = monde();
    const ack = await requestBatteryAsk(m.deps, { askerId: SANG_EXCLU, payload: { userId: CIBLE } });
    if (!ack.success) throw new Error('ack');
    expect(await answerBatteryAsk(m.deps, { answererId: CIBLE, payload: { askId: ack.data.askId, answer: 'yes', report: report(50) } })).toMatchObject({ code: BATTERY_ERROR_CODES.ASK_GONE });
  });

  it('une réponse illisible est refusée', async () => {
    const m = monde();
    expect(await answerBatteryAsk(m.deps, { answererId: CIBLE, payload: { askId: 'x', answer: 'peut-être' } })).toMatchObject({ code: BATTERY_ERROR_CODES.INVALID });
  });
});
