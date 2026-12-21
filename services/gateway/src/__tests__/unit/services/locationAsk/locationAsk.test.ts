/**
 * « TU ES OÙ ? » (#23174) — dès Ami, sous le fantôme et l'exclusion de l'émetteur ; seul un « Oui »
 * livre ; la demande porte la position du demandeur ; une réponse, une fois ; la dernière position
 * connue reste sans TTL et s'efface dès que la paire ne peut plus la porter.
 *
 * @jest-environment node
 */
import { randomBytes } from 'node:crypto';
import { describe, it, expect } from '@jest/globals';
import { LOCATION_ASK_GONE, LOCATION_ASK_TTL_SECONDS, type LocationAskedEventData, type LocationAskAnsweredEventData } from '@meeshy/shared/types/location-ask';
import { SHARED_LOCATION_ERROR_CODES } from '@meeshy/shared/types/shared-location-constants';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { answerLocationAsk, locationAskWindowKey, requestLocationAsk, type LocationAskDeps, type LocationAskNotice } from '../../../../services/locationAsk/locationAsk';
import { forgetKnownPositionsAfterGhost, knownPositionsServedTo, settleKnownPositionsBetween, withdrawKnownPosition } from '../../../../services/locationAsk/locationKnownServed';
import { locationKnownKey } from '../../../../services/locationAsk/locationKnownStore';
import { prepareAccountExit } from '../../../../services/relations/accountExitLive';
import { accountExitDepsAround } from '../relations/accountExitWorld';
import { ADULT_BIRTH, messagingWorld, table } from '../../../helpers/messaging-circle-world';
import { locationAskCacheInMemory, locationKnownInMemory } from './locationAskWorld';
import { sharedLocationKvEnMemoire } from '../../../helpers/shared-location-kv';
import { forgetSharedLocationFor, sharedLocationForgottenFor } from '../../../../services/sharedLocation/sharedLocationForget';

const MINA = '6500000000000000000000a1';
const AMI = '6500000000000000000000f1';
const CONNAISSANCE = '6500000000000000000000c1';
const EXCLU = '6500000000000000000000f2';
const FANTOME = '6500000000000000000000f3';
const T0 = Date.parse('2026-12-10T18:00:00.000Z');
const at = (ms: number) => new Date(ms).toISOString();
const PARIS = { latitude: 48.8566, longitude: 2.3522, accuracy: 12, measuredAt: at(T0 - 60_000) };
const LYON = { latitude: 45.764, longitude: 4.8357, measuredAt: at(T0 - 30_000) };

function monde(options: { readonly users?: Record<string, Record<string, unknown>> } = {}) {
  const world = messagingWorld({
    links: [[MINA, AMI, 'FRIEND'], [MINA, CONNAISSANCE, 'ACQUAINTANCE'], [MINA, EXCLU, 'FRIEND'], [MINA, FANTOME, 'CLOSE']],
    users: [MINA, AMI, CONNAISSANCE, EXCLU, FANTOME].map((id) => ({
      id,
      birthDate: ADULT_BIRTH,
      role: 'USER',
      username: `u${id.slice(-2)}`,
      displayName: id === AMI ? 'Awa' : null,
      avatar: null,
      locationGhostAt: id === FANTOME ? new Date(T0 - 3_600_000) : null,
      ...(options.users?.[id] ?? {}),
    })),
  });
  const settings = table([{ ownerId: MINA, otherId: EXCLU, locationShared: false, locationWithdrawnAt: new Date(T0 - 86_400_000) }]);
  const emissions: Array<{ room: string; event: string; data: unknown }> = [];
  const notices: LocationAskNotice[] = [];
  const reports: unknown[] = [];
  const known = locationKnownInMemory();
  const deferred: Array<() => Promise<void>> = [];
  const livrer = async () => {
    const works = deferred.splice(0);
    await Promise.all(works.map((work) => work()));
  };
  const cache = locationAskCacheInMemory();
  let now = T0;
  const held = sharedLocationKvEnMemoire({ horloge: () => now });
  const deps: LocationAskDeps = {
    prisma: { ...world.prisma, relationFeatureSetting: settings } as unknown as LocationAskDeps['prisma'],
    cache,
    known,
    held,
    io: { to: (room: string) => ({ emit: (event: string, data: unknown) => emissions.push({ room, event, data }) }) } as unknown as LocationAskDeps['io'],
    now: () => now,
    notify: async (notice) => {
      notices.push(notice);
    },
    report: (error) => reports.push(error),
    defer: (work) => {
      deferred.push(work);
    },
  };
  const read = (readerId: string) => knownPositionsServedTo({ prisma: deps.prisma, known, now: () => now, report: deps.report }, readerId);
  return { deps, held, world, settings, emissions, notices, reports, known, cache, read, livrer, deferred, advance: (ms: number) => (now += ms) };
}

type Monde = ReturnType<typeof monde>;

async function demander(m: Monde, payload: Record<string, unknown> = { userId: MINA, own: LYON }, askerId = AMI) {
  const ack = await requestLocationAsk(m.deps, { askerId, payload });
  if (!ack.success) throw new Error(ack.code);
  await m.livrer();
  return ack.data.askId;
}

const askedEvents = (m: Monde) => m.emissions.filter((e) => e.event === SERVER_EVENTS.LOCATION_ASKED);
const answeredEvents = (m: Monde) => m.emissions.filter((e) => e.event === SERVER_EVENTS.LOCATION_ASK_ANSWERED);

describe('location:ask — la demande', () => {
  it('nomme le demandeur et porte SA position : elle devient sa dernière position connue chez la personne sollicitée', async () => {
    const m = monde();
    const askId = await demander(m);

    expect(askId).toMatch(/^[0-9a-f]{32}$/);
    expect(askedEvents(m)).toHaveLength(1);
    expect(askedEvents(m)[0]!.room).toBe(ROOMS.user(MINA));
    expect(askedEvents(m)[0]!.data as LocationAskedEventData).toEqual({
      askId,
      askedAt: at(T0),
      asker: { id: AMI, username: 'uf1', displayName: 'Awa', avatar: null },
      askerPosition: { latitude: LYON.latitude, longitude: LYON.longitude, measuredAt: LYON.measuredAt },
    });
    expect(m.notices).toEqual([{ kind: 'ask', recipientId: MINA, asker: expect.objectContaining({ id: AMI }), askId }]);
    expect(await m.read(MINA)).toEqual([{ userId: AMI, latitude: LYON.latitude, longitude: LYON.longitude, at: LYON.measuredAt }]);
    expect(await m.read(AMI)).toEqual([]);
  });

  it('nomme le demandeur AVEC son contour équipé (#23237) : la fiche le peint sans attendre une autre charge', async () => {
    const m = monde({ users: { [AMI]: { equippedAvatarRing: 'contours-essentiels/filet' } } });
    await demander(m);

    expect((askedEvents(m)[0]!.data as LocationAskedEventData).asker).toEqual({
      id: AMI,
      username: 'uf1',
      displayName: 'Awa',
      avatar: null,
      profileDecor: { avatarRing: { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null } },
    });
    expect(JSON.stringify(askedEvents(m)[0]!.data)).not.toContain('equippedAvatarRing');
  });

  it('la position gardée est SCELLÉE : jamais une coordonnée en clair dans Redis', async () => {
    const previous = process.env.SECRETS_AT_REST_KEY;
    process.env.SECRETS_AT_REST_KEY = randomBytes(32).toString('base64');
    try {
      const m = monde();
      await demander(m);
      const raw = m.known.values.get(locationKnownKey({ readerId: MINA, emitterId: AMI }))!;
      expect(raw).toMatch(/^v1:/);
      expect(raw).not.toContain('45.764');
      expect(await m.read(MINA)).toEqual([expect.objectContaining({ userId: AMI, latitude: LYON.latitude })]);
    } finally {
      if (previous === undefined) delete process.env.SECRETS_AT_REST_KEY;
      else process.env.SECRETS_AT_REST_KEY = previous;
    }
  });

  it('part sans position quand le demandeur n’en joint pas', async () => {
    const m = monde();
    await demander(m, { userId: MINA });
    expect((askedEvents(m)[0]!.data as LocationAskedEventData).askerPosition).toBeNull();
    expect(await m.read(MINA)).toEqual([]);
  });

  it('dès Ami seulement, jamais à soi ; une fois toutes les 30 minutes par paire', async () => {
    const m = monde();
    expect(await requestLocationAsk(m.deps, { askerId: CONNAISSANCE, payload: { userId: MINA } })).toMatchObject({ code: SHARED_LOCATION_ERROR_CODES.REQUEST_FORBIDDEN });
    expect(await requestLocationAsk(m.deps, { askerId: MINA, payload: { userId: MINA } })).toMatchObject({ code: SHARED_LOCATION_ERROR_CODES.REQUEST_FORBIDDEN });
    await demander(m);
    expect(await requestLocationAsk(m.deps, { askerId: AMI, payload: { userId: MINA } })).toMatchObject({ code: SHARED_LOCATION_ERROR_CODES.REQUEST_TOO_SOON });
    expect(m.cache.entries.get(locationAskWindowKey(MINA, AMI))?.ttl).toBe(30 * 60);
  });

  it('un compte bloqué n’atteint rien', async () => {
    const m = monde({ users: { [MINA]: { blockedUserIds: [AMI] } } });
    expect(await requestLocationAsk(m.deps, { askerId: AMI, payload: { userId: MINA, own: LYON } })).toMatchObject({ code: SHARED_LOCATION_ERROR_CODES.REQUEST_FORBIDDEN });
    expect(m.emissions).toEqual([]);
  });

  it.each([
    ['un demandeur que la personne a EXCLU', EXCLU, MINA],
    ['une personne en FANTÔME', MINA, FANTOME],
  ])('%s : l’accusé a la même forme, mais rien n’atteint personne — ni la demande, ni la position jointe', async (_cas, askerId, targetId) => {
    const m = monde();
    const ack = await requestLocationAsk(m.deps, { askerId, payload: { userId: targetId, own: LYON } });
    expect(m.deferred).toEqual([]);
    await m.livrer();
    expect(ack).toMatchObject({ success: true, data: { askId: expect.stringMatching(/^[0-9a-f]{32}$/), askedAt: at(T0) } });
    expect(m.emissions).toEqual([]);
    expect(m.notices).toEqual([]);
    expect(m.known.values.size).toBe(0);
    expect(await requestLocationAsk(m.deps, { askerId, payload: { userId: targetId } })).toMatchObject({ code: SHARED_LOCATION_ERROR_CODES.REQUEST_TOO_SOON });
  });

  it('un demandeur en fantôme demande quand même, mais sa position ne part pas', async () => {
    const m = monde();
    const askId = await demander(m, { userId: MINA, own: PARIS }, FANTOME);
    expect((askedEvents(m)[0]!.data as LocationAskedEventData)).toMatchObject({ askId, askerPosition: null });
    expect(m.known.values.size).toBe(0);
  });

  it('l’accusé d’une demande servie part AVANT toute livraison : il n’attend ni la notification ni Redis, et une livraison qui tombe ne le change pas', async () => {
    const m = monde();
    const ack = await requestLocationAsk(m.deps, { askerId: AMI, payload: { userId: MINA, own: LYON } });
    expect(ack).toMatchObject({ success: true });
    expect(m.emissions).toEqual([]);
    expect(m.notices).toEqual([]);
    expect(m.known.values.size).toBe(0);
    expect(m.deferred).toHaveLength(1);
  });

  it('une position jointe plus vieille qu’un jour est refusée, exclu ou non — avant toute décision', async () => {
    const vieille = { ...LYON, measuredAt: at(T0 - 25 * 3_600_000) };
    for (const askerId of [AMI, EXCLU]) {
      const m = monde();
      expect(await requestLocationAsk(m.deps, { askerId, payload: { userId: MINA, own: vieille } })).toMatchObject({ code: SHARED_LOCATION_ERROR_CODES.INVALID });
      expect(m.cache.entries.size).toBe(0);
    }
  });

  it('une charge illisible est refusée', async () => {
    const m = monde();
    expect(await requestLocationAsk(m.deps, { askerId: AMI, payload: { userId: MINA, own: { latitude: 91, longitude: 0, measuredAt: at(T0) } } })).toMatchObject({ code: SHARED_LOCATION_ERROR_CODES.INVALID });
  });
});

describe('location:ask-answer — la réponse', () => {
  it('« Oui » fait du demandeur un DÉTENTEUR : un oubli de la personne sollicitée l’atteint, daté de la mesure reçue (#24988)', async () => {
    const m = monde();
    const askId = await demander(m);
    await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'yes', position: PARIS } });
    const oubli = { store: m.held, io: undefined, now: () => T0 + 3_600_000, report: () => undefined };
    await forgetSharedLocationFor(oubli, { emitterId: MINA, readerIds: [AMI] });
    expect(await sharedLocationForgottenFor(oubli, AMI)).toEqual([{ userId: MINA, at: PARIS.measuredAt }]);
  });

  it('la position jointe à la demande fait de la personne sollicitée une détentrice du demandeur (#24988)', async () => {
    const m = monde();
    await demander(m);
    const oubli = { store: m.held, io: undefined, now: () => T0 + 3_600_000, report: () => undefined };
    await forgetSharedLocationFor(oubli, { emitterId: AMI, readerIds: [MINA] });
    expect((await sharedLocationForgottenFor(oubli, MINA)).map((o) => o.userId)).toEqual([AMI]);
  });

  it('« Oui » envoie la position exacte au demandeur, UNE fois, et elle devient sa dernière position connue', async () => {
    const m = monde();
    const askId = await demander(m);

    const ack = await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'yes', position: PARIS } });

    expect(ack).toEqual({ success: true, data: { answeredAt: at(T0) } });
    expect(answeredEvents(m)).toEqual([{
      room: ROOMS.user(AMI),
      event: SERVER_EVENTS.LOCATION_ASK_ANSWERED,
      data: { askId, userId: MINA, answer: 'yes', position: { latitude: PARIS.latitude, longitude: PARIS.longitude, accuracy: 12, measuredAt: PARIS.measuredAt }, answeredAt: at(T0) } satisfies LocationAskAnsweredEventData,
    }]);
    expect(m.notices.at(-1)).toEqual({ kind: 'answer', recipientId: AMI, answererId: MINA, answer: 'yes' });
    expect(await m.read(AMI)).toEqual([{ userId: MINA, latitude: PARIS.latitude, longitude: PARIS.longitude, accuracy: 12, at: PARIS.measuredAt }]);
    expect(await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'yes', position: LYON } })).toMatchObject({ code: LOCATION_ASK_GONE });
    expect(answeredEvents(m)).toHaveLength(1);
  });

  it('« Non » n’envoie aucune position ; « Oui » sans position est illisible', async () => {
    const m = monde();
    const askId = await demander(m);
    expect(await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'yes' } })).toMatchObject({ code: SHARED_LOCATION_ERROR_CODES.INVALID });
    expect(await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'no', position: PARIS } })).toMatchObject({ code: SHARED_LOCATION_ERROR_CODES.INVALID });

    await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'no' } });

    expect(answeredEvents(m).map((e) => e.data)).toEqual([{ askId, userId: MINA, answer: 'no', position: null, answeredAt: at(T0) }]);
    expect(await m.read(AMI)).toEqual([]);
  });

  it('un « Oui » portant une position plus vieille qu’un jour est refusé SANS consommer la demande', async () => {
    const m = monde();
    const askId = await demander(m);
    expect(await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'yes', position: { ...PARIS, measuredAt: at(T0 - 25 * 3_600_000) } } })).toMatchObject({ code: SHARED_LOCATION_ERROR_CODES.INVALID });
    expect(await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'yes', position: PARIS } })).toMatchObject({ success: true });
  });

  it('une position mesurée « dans le futur » est datée de sa réception', async () => {
    const m = monde();
    const askId = await demander(m);
    await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'yes', position: { ...PARIS, measuredAt: at(T0 + 3_600_000) } } });
    expect((await m.read(AMI))[0]!.at).toBe(at(T0));
  });

  it('personne d’autre que la personne sollicitée ne peut répondre', async () => {
    const m = monde();
    const askId = await demander(m);
    expect(await answerLocationAsk(m.deps, { answererId: CONNAISSANCE, payload: { askId, answer: 'yes', position: PARIS } })).toMatchObject({ code: LOCATION_ASK_GONE });
    expect(answeredEvents(m)).toEqual([]);
  });

  it('fermer n’envoie rien : sans réponse, la demande expire en 15 minutes', async () => {
    const m = monde();
    const askId = await demander(m);
    expect(m.cache.entries.get(`location:ask:${askId}`)?.ttl).toBe(LOCATION_ASK_TTL_SECONDS);
    m.cache.entries.delete(`location:ask:${askId}`);
    expect(await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'yes', position: PARIS } })).toMatchObject({ code: LOCATION_ASK_GONE });
    expect(answeredEvents(m)).toEqual([]);
  });

  it('une demande silencieuse n’existe pas : on ne peut pas y répondre', async () => {
    const m = monde();
    const ack = await requestLocationAsk(m.deps, { askerId: EXCLU, payload: { userId: MINA } });
    if (!ack.success) throw new Error('ack');
    expect(await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId: ack.data.askId, answer: 'yes', position: PARIS } })).toMatchObject({ code: LOCATION_ASK_GONE });
  });

  it('la loi est RELUE à la réponse : un blocage ou un fantôme posé entre-temps ne livre rien', async () => {
    for (const change of [{ blockedUserIds: [AMI] }, { locationGhostAt: new Date(T0) }]) {
      const m = monde();
      const askId = await demander(m);
      Object.assign(m.world.users.rows.find((row) => row.id === MINA)!, change);
      expect(await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'yes', position: PARIS } })).toMatchObject({ success: true });
      expect(answeredEvents(m)).toEqual([]);
      expect(m.known.values.has(locationKnownKey({ readerId: AMI, emitterId: MINA }))).toBe(false);
    }
  });
});

describe('la dernière position connue', () => {
  it('reste sans TTL, et une nouvelle réponse la remplace', async () => {
    const m = monde();
    const first = await demander(m);
    await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId: first, answer: 'yes', position: PARIS } });
    m.advance(40 * 24 * 3_600_000);
    expect(await m.read(AMI)).toHaveLength(1);
    m.cache.entries.delete(locationAskWindowKey(MINA, AMI));
    const second = await demander(m, { userId: MINA });
    await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId: second, answer: 'yes', position: { ...LYON, measuredAt: at(T0 + 40 * 24 * 3_600_000) } } });
    expect(await m.read(AMI)).toEqual([expect.objectContaining({ userId: MINA, latitude: LYON.latitude })]);
  });

  it.each([
    ['la relation passe sous Ami', (m: Monde) => m.world.relations.prisma.userRelation.updateMany({ where: {}, data: { grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' } })],
    ['un blocage', (m: Monde) => Object.assign(m.world.users.rows.find((row) => row.id === AMI)!, { blockedUserIds: [MINA] })],
    ['le compte de l’émetteur est supprimé', (m: Monde) => Object.assign(m.world.users.rows.find((row) => row.id === MINA)!, { isActive: false, deletedAt: new Date(T0) })],
    ['l’émetteur passe en fantôme', (m: Monde) => Object.assign(m.world.users.rows.find((row) => row.id === MINA)!, { locationGhostAt: new Date(T0) })],
    ['l’émetteur exclut le lecteur', (m: Monde) => m.settings.rows.push({ ownerId: MINA, otherId: AMI, locationWithdrawnAt: new Date(T0) })],
  ])('n’est plus servie ET s’efface quand %s', async (_cas, change) => {
    const m = monde();
    const askId = await demander(m);
    await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'yes', position: PARIS } });
    await change(m);

    expect(await m.read(AMI)).toEqual([]);
    expect(m.known.values.has(locationKnownKey({ readerId: AMI, emitterId: MINA }))).toBe(false);
  });

  it.each([
    ['la relation passe sous Ami, puis remonte', (m: Monde) => m.world.relations.prisma.userRelation.updateMany({ where: {}, data: { grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' } }), (m: Monde) => m.world.relations.prisma.userRelation.updateMany({ where: {}, data: { grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND' } })],
    ['un blocage, puis le déblocage', (m: Monde) => Object.assign(m.world.users.rows.find((row) => row.id === AMI)!, { blockedUserIds: [MINA] }), (m: Monde) => Object.assign(m.world.users.rows.find((row) => row.id === AMI)!, { blockedUserIds: [] })],
    ['l’émetteur exclut le lecteur, puis le rétablit', (m: Monde) => m.settings.rows.push({ ownerId: MINA, otherId: AMI, locationWithdrawnAt: new Date(T0) }), (m: Monde) => m.settings.rows.splice(m.settings.rows.length - 1, 1)],
  ])('effacée AU GESTE : %s ne la fait pas revenir, même sans lecture entre les deux', async (_cas, fermer, rouvrir) => {
    const m = monde();
    const askId = await demander(m);
    await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'yes', position: PARIS } });
    await fermer(m);
    await settleKnownPositionsBetween({ prisma: m.deps.prisma, known: m.known, now: () => T0 }, { userA: MINA, userB: AMI });
    await rouvrir(m);

    expect(await m.read(AMI)).toEqual([]);
  });

  it('effacée À L’ENTRÉE en fantôme : la sortie ne la fait pas revenir ; ce que le fantôme connaît reste', async () => {
    const m = monde();
    const askId = await demander(m);
    await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'yes', position: PARIS } });
    await forgetKnownPositionsAfterGhost({ known: m.known, prisma: m.deps.prisma }, MINA);

    expect(await m.read(AMI)).toEqual([]);
    expect(await m.read(MINA)).toHaveLength(1);
  });

  it('un changement qui laisse la loi ouverte n’efface rien', async () => {
    const m = monde();
    const askId = await demander(m);
    await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'yes', position: PARIS } });
    await settleKnownPositionsBetween({ prisma: m.deps.prisma, known: m.known, now: () => T0 }, { userA: MINA, userB: AMI });
    expect(m.known.values.size).toBe(2);
  });

  it('la personne la retire elle-même', async () => {
    const m = monde();
    const askId = await demander(m);
    await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'yes', position: PARIS } });
    await withdrawKnownPosition({ known: m.known }, { emitterId: MINA, readerId: AMI });
    expect(await m.read(AMI)).toEqual([]);
    expect(await m.read(MINA)).toHaveLength(1);
  });

  it('un compte qui part pour de bon est oublié des deux côtés, par la sortie de compte', async () => {
    const m = monde();
    const askId = await demander(m);
    await answerLocationAsk(m.deps, { answererId: MINA, payload: { askId, answer: 'yes', position: PARIS } });
    expect(m.known.values.size).toBe(2);
    const base = { prisma: m.deps.prisma, io: m.deps.io, now: () => T0 } as never;
    const exit = { ...accountExitDepsAround(base, {}), locationKnown: m.known };

    await (await prepareAccountExit(exit, MINA))({ forget: false });
    expect(m.known.values.size).toBe(2);
    await (await prepareAccountExit(exit, MINA))({ forget: true });
    expect(m.known.values.size).toBe(0);
    expect([...m.known.sets.values()].every((set) => set.size === 0)).toBe(true);
  });
});
