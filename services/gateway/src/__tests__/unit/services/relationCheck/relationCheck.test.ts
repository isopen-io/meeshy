/**
 * « TU VAS BIEN ? » et « DISPO POUR UN APPEL ? » (#25268) — dès Ami ; le malaise suit la loi du
 * Bring et se tait devant un Bring coupé ; une demande par paire et par type toutes les 10 minutes ;
 * une réponse, une fois, du seul sollicité, la loi relue ; un Bring arrêté par son destinataire dit
 * « Je vais bien ».
 *
 * @jest-environment node
 */
import { randomBytes } from 'node:crypto';
import { describe, it, expect } from '@jest/globals';
import { RELATION_CHECK_ERROR_CODES, RELATION_CHECK_TTL_SECONDS, RELATION_CHECK_WINDOW_MINUTES } from '@meeshy/shared/types/relation-check';
import { BLOOD_BUNDLE_VERSION } from '@meeshy/shared/utils/blood-bundle';
import {
  announceFineAfterBringStop,
  answerRelationCheck,
  relationCheckWindowKey,
  requestRelationCheck,
  type RelationCheckDeps,
  type RelationCheckNotice,
} from '../../../../services/relationCheck/relationCheck';
import { ADULT_BIRTH, MINOR_BIRTH, messagingWorld } from '../../../helpers/messaging-circle-world';
import { locationAskCacheInMemory } from '../locationAsk/locationAskWorld';

const MINA = '6500000000000000000000a1';
const AMI = '6500000000000000000000f1';
const CONNAISSANCE = '6500000000000000000000c1';
const COUPE = '6500000000000000000000f2';
const MINEUR = '6500000000000000000000f3';
const SANG = '6500000000000000000000f4';
const T0 = Date.parse('2026-12-20T18:00:00.000Z');

type Setting = { readonly ownerId: string; readonly otherId: string } & Readonly<Record<string, unknown>>;

const matches = (value: unknown, condition: unknown): boolean =>
  condition !== null && typeof condition === 'object' && 'in' in condition ? (condition as { in: unknown[] }).in.includes(value) : value === condition;

const pick = (row: Setting, select?: Record<string, unknown>): Record<string, unknown> =>
  select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key] ?? null])) : { ...row };

function featureSettings(rows: Setting[]) {
  return {
    rows,
    findUnique: async (args: { where: { ownerId_otherId: { ownerId: string; otherId: string } }; select?: Record<string, unknown> }) => {
      const { ownerId, otherId } = args.where.ownerId_otherId;
      const row = rows.find((r) => r.ownerId === ownerId && r.otherId === otherId);
      return row ? pick(row, args.select) : null;
    },
    findMany: async (args: { where: Record<string, unknown>; select?: Record<string, unknown> }) =>
      rows.filter((row) => Object.entries(args.where).every(([column, condition]) => matches(row[column], condition))).map((row) => pick(row, args.select)),
  };
}

function monde() {
  const world = messagingWorld({
    links: [[MINA, AMI, 'FRIEND'], [MINA, CONNAISSANCE, 'ACQUAINTANCE'], [MINA, COUPE, 'CLOSE'], [MINA, MINEUR, 'FRIEND'], [MINA, SANG, 'BLOOD']],
    users: [MINA, AMI, CONNAISSANCE, COUPE, MINEUR, SANG].map((id) => ({
      id,
      birthDate: id === MINEUR ? MINOR_BIRTH : ADULT_BIRTH,
      role: 'USER',
      username: `u${id.slice(-2)}`,
      displayName: null,
      avatar: null,
    })),
  });
  const settings = featureSettings([{ ownerId: MINA, otherId: COUPE, bringBlockedAt: new Date(T0 - 86_400_000) }]);
  const notices: RelationCheckNotice[] = [];
  const reports: unknown[] = [];
  const deferred: Array<() => Promise<void>> = [];
  const cache = locationAskCacheInMemory();
  let now = T0;
  const deps: RelationCheckDeps = {
    prisma: { ...world.prisma, relationFeatureSetting: settings } as unknown as RelationCheckDeps['prisma'],
    cache,
    now: () => now,
    notify: async (notice) => {
      notices.push(notice);
    },
    report: (error) => reports.push(error),
    defer: (work) => {
      deferred.push(work);
    },
  };
  const livrer = async () => {
    await Promise.all(deferred.splice(0).map((work) => work()));
  };
  return { deps, world, settings, notices, reports, cache, deferred, livrer, advance: (ms: number) => (now += ms) };
}

type Monde = ReturnType<typeof monde>;

async function demander(m: Monde, kind: 'wellbeing' | 'call' = 'wellbeing', askerId = AMI, targetId = MINA) {
  const ack = await requestRelationCheck(m.deps, { askerId, targetId, body: { kind } });
  if (!('data' in ack)) throw new Error(ack.code);
  await m.livrer();
  return ack.data;
}

const codeOf = (outcome: { readonly success: boolean }) => ('code' in outcome ? outcome.code : 'ok');

describe('relation check — la demande', () => {
  it.each([['wellbeing'], ['call']] as const)('%s : un ami est sollicité, d’une notification qui nomme le demandeur', async (kind) => {
    const m = monde();
    const ack = await demander(m, kind);

    expect(ack).toEqual({ askId: expect.stringMatching(/^[0-9a-f]{32}$/), kind, askedAt: new Date(T0).toISOString() });
    expect(m.notices).toEqual([{ kind: 'ask', check: kind, recipientId: MINA, askerId: AMI, askId: ack.askId }]);
  });

  it('la demande gardée est SCELLÉE : ni identifiant ni type en clair dans le cache', async () => {
    const previous = process.env.SECRETS_AT_REST_KEY;
    process.env.SECRETS_AT_REST_KEY = randomBytes(32).toString('base64');
    try {
      const m = monde();
      const { askId } = await demander(m);
      const stored = m.cache.entries.get(`relation-check:ask:${askId}`)!;
      expect(stored.value).toMatch(/^v1:/);
      expect(stored.value).not.toContain(AMI);
      expect(stored.ttl).toBe(RELATION_CHECK_TTL_SECONDS);
    } finally {
      if (previous === undefined) delete process.env.SECRETS_AT_REST_KEY;
      else process.env.SECRETS_AT_REST_KEY = previous;
    }
  });

  it.each([
    ['une connaissance (sous Ami)', CONNAISSANCE, MINA],
    ['soi-même', MINA, MINA],
    ['un adulte sans lien face à un mineur', AMI, MINEUR],
  ])('refuse %s, sans rien livrer', async (_label, askerId, targetId) => {
    const m = monde();
    const outcome = await requestRelationCheck(m.deps, { askerId, targetId, body: { kind: 'wellbeing' } });
    await m.livrer();

    expect(codeOf(outcome)).toBe(RELATION_CHECK_ERROR_CODES.FORBIDDEN);
    expect(m.notices).toEqual([]);
  });

  it('un mineur est sollicité par l’ami qui le connaît', async () => {
    const m = monde();
    await demander(m, 'wellbeing', MINA, MINEUR);

    expect(m.notices).toEqual([expect.objectContaining({ kind: 'ask', check: 'wellbeing', recipientId: MINEUR, askerId: MINA })]);
  });

  it('refuse un ami que la personne a BLOQUÉ', async () => {
    const m = monde();
    Object.assign(m.world.users.rows.find((row) => row.id === MINA)!, { blockedUserIds: [AMI] });
    const outcome = await requestRelationCheck(m.deps, { askerId: AMI, targetId: MINA, body: { kind: 'call' } });

    expect(codeOf(outcome)).toBe(RELATION_CHECK_ERROR_CODES.FORBIDDEN);
  });

  it.each([[{}], [{ kind: 'battery' }], [{ kind: 'call', extra: 1 }], [null]])('refuse un corps illisible %j', async (body) => {
    const m = monde();
    const outcome = await requestRelationCheck(m.deps, { askerId: AMI, targetId: MINA, body });

    expect(codeOf(outcome)).toBe(RELATION_CHECK_ERROR_CODES.INVALID);
  });

  it('un Bring COUPÉ tait le malaise : même accusé, aucune notification, aucune demande gardée', async () => {
    const m = monde();
    const ack = await demander(m, 'wellbeing', COUPE);

    expect(ack).toEqual(expect.objectContaining({ kind: 'wellbeing', askedAt: new Date(T0).toISOString() }));
    expect(m.notices).toEqual([]);
    expect(m.cache.entries.has(`relation-check:ask:${ack.askId}`)).toBe(false);
  });

  it('entre Sangs qui ont accepté le palier, un Bring coupé ne tait PAS le malaise — comme le Bring', async () => {
    const m = monde();
    m.settings.rows.push({ ownerId: MINA, otherId: SANG, bringBlockedAt: new Date(T0 - 1), bloodBundleAcceptedAt: new Date(T0 - 2), bloodBundleVersion: BLOOD_BUNDLE_VERSION });
    await demander(m, 'wellbeing', SANG);

    expect(m.notices).toEqual([expect.objectContaining({ kind: 'ask', check: 'wellbeing', askerId: SANG })]);
  });

  it('entre Sangs SANS le palier accepté, le Bring coupé tait le malaise', async () => {
    const m = monde();
    m.settings.rows.push({ ownerId: MINA, otherId: SANG, bringBlockedAt: new Date(T0 - 1) });
    await demander(m, 'wellbeing', SANG);

    expect(m.notices).toEqual([]);
  });

  it('un demandeur EXCLU de « Dispo pour un appel » reçoit le même accusé, et rien ne part', async () => {
    const m = monde();
    m.settings.rows.push({ ownerId: MINA, otherId: AMI, callAvailabilityShared: false });
    const ack = await demander(m, 'call');

    expect(ack).toEqual(expect.objectContaining({ kind: 'call', askedAt: new Date(T0).toISOString() }));
    expect(m.notices).toEqual([]);
  });

  it('une personne en MODE FANTÔME ne reçoit aucune demande d’appel', async () => {
    const m = monde();
    Object.assign(m.world.users.rows.find((row) => row.id === MINA)!, { locationGhostAt: new Date(T0 - 1) });
    await demander(m, 'call');

    expect(m.notices).toEqual([]);
  });

  it('un Bring coupé ne tait PAS la demande d’appel', async () => {
    const m = monde();
    await demander(m, 'call', COUPE);

    expect(m.notices).toEqual([expect.objectContaining({ kind: 'ask', check: 'call', askerId: COUPE })]);
  });

  it('une demande par paire et par type toutes les 10 minutes ; l’autre type reste ouvert', async () => {
    const m = monde();
    await demander(m, 'wellbeing');

    const again = await requestRelationCheck(m.deps, { askerId: AMI, targetId: MINA, body: { kind: 'wellbeing' } });
    expect(codeOf(again)).toBe(RELATION_CHECK_ERROR_CODES.TOO_SOON);
    expect(m.cache.entries.get(relationCheckWindowKey(MINA, AMI, 'wellbeing'))?.ttl).toBe(RELATION_CHECK_WINDOW_MINUTES * 60);

    await demander(m, 'call');
    expect(m.notices.map((n) => n.check)).toEqual(['wellbeing', 'call']);
  });

  it('la livraison part APRÈS l’accusé : rien n’est notifié avant que le travail différé tourne', async () => {
    const m = monde();
    const ack = await requestRelationCheck(m.deps, { askerId: AMI, targetId: MINA, body: { kind: 'call' } });

    expect('data' in ack).toBe(true);
    expect(m.notices).toEqual([]);
    expect(m.deferred).toHaveLength(1);
  });

  it('une notification qui échoue est rapportée, la demande reste répondable', async () => {
    const m = monde();
    const failure = new Error('push');
    m.deps = { ...m.deps, notify: async () => Promise.reject(failure) } as RelationCheckDeps;
    const { askId } = await demander(m, 'wellbeing');

    expect(m.reports).toEqual([failure]);
    expect(m.cache.entries.has(`relation-check:ask:${askId}`)).toBe(true);
  });
});

describe('relation check — la réponse', () => {
  it('« Je vais bien » revient au demandeur, une fois', async () => {
    const m = monde();
    const { askId } = await demander(m, 'wellbeing');
    m.advance(60_000);

    const answered = await answerRelationCheck(m.deps, { answererId: MINA, askId, body: { answer: 'fine' } });

    expect(answered).toEqual({ success: true, data: { kind: 'wellbeing', answer: 'fine', answeredAt: new Date(T0 + 60_000).toISOString() } });
    expect(m.notices.at(-1)).toEqual({ kind: 'answer', check: 'wellbeing', recipientId: AMI, answererId: MINA, answer: 'fine', via: 'ask' });

    const twice = await answerRelationCheck(m.deps, { answererId: MINA, askId, body: { answer: 'fine' } });
    expect(codeOf(twice)).toBe(RELATION_CHECK_ERROR_CODES.GONE);
    expect(m.notices.filter((n) => n.kind === 'answer')).toHaveLength(1);
  });

  it.each([['available'], ['not-now']] as const)('« %s » répond à une demande d’appel', async (answer) => {
    const m = monde();
    const { askId } = await demander(m, 'call');

    await answerRelationCheck(m.deps, { answererId: MINA, askId, body: { answer } });

    expect(m.notices.at(-1)).toEqual(expect.objectContaining({ kind: 'answer', check: 'call', answer, recipientId: AMI }));
  });

  it('une réponse d’un autre type est refusée et ne consomme pas la demande', async () => {
    const m = monde();
    const { askId } = await demander(m, 'call');

    const wrong = await answerRelationCheck(m.deps, { answererId: MINA, askId, body: { answer: 'fine' } });
    expect(codeOf(wrong)).toBe(RELATION_CHECK_ERROR_CODES.INVALID);

    const right = await answerRelationCheck(m.deps, { answererId: MINA, askId, body: { answer: 'available' } });
    expect(codeOf(right)).toBe('ok');
  });

  it('seul le sollicité répond : le demandeur ou un tiers voient une demande qui n’existe pas', async () => {
    const m = monde();
    const { askId } = await demander(m, 'wellbeing');

    for (const answererId of [AMI, CONNAISSANCE]) {
      const outcome = await answerRelationCheck(m.deps, { answererId, askId, body: { answer: 'fine' } });
      expect(codeOf(outcome)).toBe(RELATION_CHECK_ERROR_CODES.GONE);
    }
    expect(m.notices.filter((n) => n.kind === 'answer')).toEqual([]);
  });

  it('une demande inconnue ou un identifiant mal formé ne lisent rien', async () => {
    const m = monde();
    const unknown = await answerRelationCheck(m.deps, { answererId: MINA, askId: 'a'.repeat(32), body: { answer: 'fine' } });
    const malformed = await answerRelationCheck(m.deps, { answererId: MINA, askId: 'nope', body: { answer: 'fine' } });

    expect(codeOf(unknown)).toBe(RELATION_CHECK_ERROR_CODES.GONE);
    expect(codeOf(malformed)).toBe(RELATION_CHECK_ERROR_CODES.INVALID);
  });

  it('la loi est RELUE : un blocage posé entre la demande et la réponse consomme la réponse sans rien livrer', async () => {
    const m = monde();
    const { askId } = await demander(m, 'wellbeing');
    Object.assign(m.world.users.rows.find((row) => row.id === MINA)!, { blockedUserIds: [AMI] });

    const answered = await answerRelationCheck(m.deps, { answererId: MINA, askId, body: { answer: 'fine' } });

    expect(codeOf(answered)).toBe('ok');
    expect(m.notices.filter((n) => n.kind === 'answer')).toEqual([]);
  });

  it('une loi illisible à la réponse ne consomme PAS la demande : elle reste répondable', async () => {
    const m = monde();
    const { askId } = await demander(m, 'wellbeing');
    const findUnique = m.settings.findUnique;
    m.settings.findUnique = async () => Promise.reject(new Error('mongo'));

    await expect(answerRelationCheck(m.deps, { answererId: MINA, askId, body: { answer: 'fine' } })).rejects.toThrow('mongo');

    m.settings.findUnique = findUnique;
    const answered = await answerRelationCheck(m.deps, { answererId: MINA, askId, body: { answer: 'fine' } });
    expect(codeOf(answered)).toBe('ok');
    expect(m.notices.filter((n) => n.kind === 'answer')).toHaveLength(1);
  });

  it('une exclusion d’appel posée entre la demande et la réponse tait la réponse', async () => {
    const m = monde();
    const { askId } = await demander(m, 'call');
    m.settings.rows.push({ ownerId: MINA, otherId: AMI, callAvailabilityShared: false });

    await answerRelationCheck(m.deps, { answererId: MINA, askId, body: { answer: 'available' } });

    expect(m.notices.filter((n) => n.kind === 'answer')).toEqual([]);
  });

  it('un Bring coupé entre la demande et la réponse tait le « Je vais bien »', async () => {
    const m = monde();
    const { askId } = await demander(m, 'wellbeing');
    m.settings.rows.push({ ownerId: MINA, otherId: AMI, bringBlockedAt: new Date(T0) });

    await answerRelationCheck(m.deps, { answererId: MINA, askId, body: { answer: 'fine' } });

    expect(m.notices.filter((n) => n.kind === 'answer')).toEqual([]);
  });
});

describe('relation check — un Bring arrêté dit « Je vais bien »', () => {
  it('annonce la réponse à celui qui a sonné, par le Bring', async () => {
    const m = monde();
    await announceFineAfterBringStop(m.deps, { fromUserId: AMI, toUserId: MINA });

    expect(m.notices).toEqual([{ kind: 'answer', check: 'wellbeing', recipientId: AMI, answererId: MINA, answer: 'fine', via: 'bring' }]);
  });

  it('#26024 — la réponse donnée en arrêtant voyage avec l’annonce, qui reste unique', async () => {
    const m = monde();
    await announceFineAfterBringStop(m.deps, { fromUserId: AMI, toUserId: MINA, reply: 'ok' });

    expect(m.notices).toEqual([{ kind: 'answer', check: 'wellbeing', recipientId: AMI, answererId: MINA, answer: 'fine', via: 'bring', bringReply: 'ok' }]);
  });

  it('un échec de notification est rapporté, jamais levé', async () => {
    const failure = new Error('push');
    const reports: unknown[] = [];
    await expect(
      announceFineAfterBringStop({ notify: () => Promise.reject(failure), report: (e) => reports.push(e) }, { fromUserId: AMI, toUserId: MINA }),
    ).resolves.toBeUndefined();
    expect(reports).toEqual([failure]);
  });
});
