/**
 * #24130 — le journal d'un appel garde chaque geste : l'arrêt d'un
 * enregistrement d'écran, le partage d'écran et ses deux bornes, le micro et la
 * caméra. Une ligne ne s'écrit qu'à une TRANSITION réelle : le partageur
 * ré-annonce son partage à chaque arrivée, et un client qui redit l'état où il
 * est déjà ne remplit pas le journal.
 */
import { describe, it, expect } from '@jest/globals';
import { prismaCallCaptureJournal } from '../callCaptureJournal';

const CALL = '64b7f0c2a1b2c3d4e5f60718';
const STARTED = new Date('2026-12-16T10:00:00.000Z');

type Row = { id: string; callSessionId: string; participantId: string | null; userId: string | null; kind: string; offsetMs: number; createdAt: Date };
type KindFilter = string | { in: readonly string[] };
type Where = { callSessionId: string; participantId: string; kind: KindFilter; createdAt?: { gte: Date } };

const kindMatches = (kind: string, filter: KindFilter): boolean => (typeof filter === 'string' ? kind === filter : filter.in.includes(kind));

const fakePrisma = () => {
  const state: { rows: Row[] } = { rows: [] };
  return {
    state,
    callSession: { findUnique: async () => ({ startedAt: STARTED }) },
    callParticipant: { findFirst: async () => null },
    callCaptureEvent: {
      create: async ({ data }: { data: Omit<Row, 'id'> }) => {
        const row = { id: `c${state.rows.length}`, ...data };
        state.rows = [...state.rows, row];
        return row;
      },
      findFirst: async ({ where, orderBy }: { where: Where; orderBy?: { createdAt: 'asc' | 'desc' } }) => {
        const hits = state.rows.filter(
          (row) =>
            row.callSessionId === where.callSessionId &&
            row.participantId === where.participantId &&
            kindMatches(row.kind, where.kind) &&
            (where.createdAt === undefined || row.createdAt.getTime() >= where.createdAt.gte.getTime()),
        );
        const ordered = orderBy?.createdAt === 'desc' ? [...hits].reverse() : hits;
        return ordered[0] ?? null;
      },
      findMany: async () => state.rows,
    },
  };
};

const clocked = () => {
  const clock = { seconds: 0 };
  const prisma = fakePrisma();
  const journal = prismaCallCaptureJournal(prisma as never, () => new Date(STARTED.getTime() + clock.seconds * 1000));
  return { clock, prisma, journal };
};

const karim = { callId: CALL, participantId: 'p-karim', userId: 'u-karim' } as const;

describe('callCaptureJournal — chaque geste de l’appel, à sa transition (#24130)', () => {
  it('garde le début et l’arrêt d’un partage, et écarte la ré-annonce d’un partage en cours', async () => {
    const { clock, prisma, journal } = clocked();
    clock.seconds = 10;
    const started = await journal.mediaChanged({ ...karim, kind: 'screen-share-started' });
    clock.seconds = 20;
    const reannounced = await journal.mediaChanged({ ...karim, kind: 'screen-share-started' });
    clock.seconds = 30;
    const stopped = await journal.mediaChanged({ ...karim, kind: 'screen-share-stopped' });
    const stoppedTwice = await journal.mediaChanged({ ...karim, kind: 'screen-share-stopped' });

    expect([started, reannounced, stopped, stoppedTwice]).toEqual([true, false, true, false]);
    expect(prisma.state.rows.map((row) => [row.kind, row.offsetMs, row.participantId, row.userId])).toEqual([
      ['screen-share-started', 10_000, 'p-karim', 'u-karim'],
      ['screen-share-stopped', 30_000, 'p-karim', 'u-karim'],
    ]);
  });

  it('n’écrit pas l’arrêt d’un partage qui n’a jamais commencé', async () => {
    const { prisma, journal } = clocked();
    expect(await journal.mediaChanged({ ...karim, kind: 'screen-share-stopped' })).toBe(false);
    expect(prisma.state.rows).toEqual([]);
  });

  it('un micro est ouvert au départ : le rétablir sans l’avoir coupé n’écrit rien', async () => {
    const { prisma, journal } = clocked();
    const unmutedFirst = await journal.mediaChanged({ ...karim, kind: 'audio-on' });
    const muted = await journal.mediaChanged({ ...karim, kind: 'audio-off' });
    const mutedAgain = await journal.mediaChanged({ ...karim, kind: 'audio-off' });
    const unmuted = await journal.mediaChanged({ ...karim, kind: 'audio-on' });

    expect([unmutedFirst, muted, mutedAgain, unmuted]).toEqual([false, true, false, true]);
    expect(prisma.state.rows.map((row) => row.kind)).toEqual(['audio-off', 'audio-on']);
  });

  it('la caméra n’a pas d’état de départ connu : son premier geste s’écrit, sa répétition non', async () => {
    const { prisma, journal } = clocked();
    const on = await journal.mediaChanged({ ...karim, kind: 'video-on' });
    const onAgain = await journal.mediaChanged({ ...karim, kind: 'video-on' });
    const off = await journal.mediaChanged({ ...karim, kind: 'video-off' });

    expect([on, onAgain, off]).toEqual([true, false, true]);
    expect(prisma.state.rows.map((row) => row.kind)).toEqual(['video-on', 'video-off']);
  });

  it('les gestes d’une personne ne bornent pas ceux d’une autre, ni d’une autre famille', async () => {
    const { prisma, journal } = clocked();
    await journal.mediaChanged({ ...karim, kind: 'audio-off' });
    const awaMuted = await journal.mediaChanged({ callId: CALL, participantId: 'p-awa', userId: 'u-awa', kind: 'audio-off' });
    const karimCamera = await journal.mediaChanged({ ...karim, kind: 'video-off' });

    expect([awaMuted, karimCamera]).toEqual([true, true]);
    expect(prisma.state.rows.map((row) => `${row.participantId}:${row.kind}`)).toEqual(['p-karim:audio-off', 'p-awa:audio-off', 'p-karim:video-off']);
  });

  it('l’arrêt d’un enregistrement d’écran s’écrit après son début, et seulement après', async () => {
    const { clock, prisma, journal } = clocked();
    const orphanStop = await journal.mediaChanged({ ...karim, kind: 'recording-stopped' });
    clock.seconds = 5;
    await journal.screenCaptureStarted({ ...karim, kind: 'recording' });
    clock.seconds = 40;
    const stop = await journal.mediaChanged({ ...karim, kind: 'recording-stopped' });

    expect([orphanStop, stop]).toEqual([false, true]);
    expect(prisma.state.rows.map((row) => row.kind)).toEqual(['recording', 'recording-stopped']);
  });

  it('un enregistrement d’écran en cours ne se redit pas, même après la fenêtre de 5 s ; un nouveau, après l’arrêt, si', async () => {
    const { clock, prisma, journal } = clocked();
    await journal.screenCaptureStarted({ ...karim, kind: 'recording' });
    clock.seconds = 60;
    const stillRecording = await journal.screenCaptureStarted({ ...karim, kind: 'recording' });
    await journal.mediaChanged({ ...karim, kind: 'recording-stopped' });
    clock.seconds = 90;
    const again = await journal.screenCaptureStarted({ ...karim, kind: 'recording' });

    expect([stillRecording, again]).toEqual([false, true]);
    expect(prisma.state.rows.map((row) => row.kind)).toEqual(['recording', 'recording-stopped', 'recording']);
  });

  it('deux annonces simultanées du même geste n’écrivent qu’une ligne', async () => {
    const { prisma, journal } = clocked();
    const both = await Promise.all([journal.mediaChanged({ ...karim, kind: 'audio-off' }), journal.mediaChanged({ ...karim, kind: 'audio-off' })]);

    expect([...both].sort()).toEqual([false, true]);
    expect(prisma.state.rows).toHaveLength(1);
  });
});
