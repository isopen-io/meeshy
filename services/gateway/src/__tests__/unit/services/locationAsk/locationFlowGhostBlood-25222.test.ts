/**
 * « TU ES OÙ ? » SOUS LE FANTÔME GLOBAL (#25222, décision porteur du 2026-12-20) : la position d'un
 * émetteur en fantôme continue d'atteindre le Sang qui tient le verrou, et lui seul. Le Sang sans
 * accord, l'Ami, la paire bloquée et le mineur protégé restent coupés ; un juge qui ne conclut pas coupe.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { locationFlowAmong, locationFlowOf } from '../../../../services/locationAsk/locationFlow';
import { forgetKnownPositionsAfterGhost } from '../../../../services/locationAsk/locationKnownServed';
import { knownPositionsOf, rememberKnownPosition } from '../../../../services/locationAsk/locationKnownStore';
import { locationKnownInMemory } from './locationAskWorld';
import { AMI, BLOQUE, EMETTEUR, LECTEURS, MINEUR, SANS_ACCORD, T0, VERROU, ghostLockWorld, withFailingSettings } from '../../../helpers/ghost-blood-lock-world';

const now = new Date(T0);
const POSITION = { latitude: 48.8566, longitude: 2.3522, at: new Date(T0 - 60_000).toISOString() };

function countingReads(prisma: PrismaClient): { readonly prisma: PrismaClient; readonly reads: string[] } {
  const reads: string[] = [];
  const counted = (model: string, delegate: object) =>
    new Proxy(delegate, {
      get: (target, key) => {
        const value = (target as Record<string | symbol, unknown>)[key];
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          reads.push(`${model}.${String(key)}`);
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
  const entries = Object.entries(prisma as unknown as Record<string, unknown>).map(([model, delegate]) => [
    model,
    typeof delegate === 'object' && delegate !== null ? counted(model, delegate) : delegate,
  ]);
  return { prisma: Object.fromEntries(entries) as unknown as PrismaClient, reads };
}

describe('locationFlowAmong — le fantôme global n’atteint pas le Sang qui tient le verrou', () => {
  it('côté émetteur : la position part vers le seul VERROU', async () => {
    const { prisma } = ghostLockWorld();
    const verdicts = await locationFlowAmong(prisma, { subjectId: EMETTEUR, subjectIs: 'emitter', otherIds: LECTEURS, now });
    expect(LECTEURS.filter((reader) => verdicts.get(reader) === 'flows')).toEqual([VERROU]);
    expect(verdicts.get(SANS_ACCORD)).toBe('excluded');
    expect(verdicts.get(AMI)).toBe('excluded');
    expect(verdicts.get(MINEUR)).toBe('excluded');
    expect(verdicts.get(BLOQUE)).toBe('closed');
  });

  it('côté lecteur : chacun lit le même verdict', async () => {
    const { prisma } = ghostLockWorld();
    const verdicts = await Promise.all(LECTEURS.map((reader) => locationFlowOf(prisma, { emitterId: EMETTEUR, readerId: reader, now })));
    expect(LECTEURS.filter((_, index) => verdicts[index] === 'flows')).toEqual([VERROU]);
    const read = await Promise.all(LECTEURS.map((reader) => locationFlowAmong(prisma, { subjectId: reader, subjectIs: 'reader', otherIds: [EMETTEUR], now })));
    expect(LECTEURS.filter((_, index) => read[index].get(EMETTEUR) === 'flows')).toEqual([VERROU]);
  });

  it('l’exclusion par personne garde son sens : un VERROU exclu ne reçoit rien', async () => {
    const { prisma } = ghostLockWorld();
    const { prisma: excluding } = ghostLockWorld({ settings: [{ ownerId: EMETTEUR, otherId: VERROU, locationWithdrawnAt: new Date(T0 - 1_000) }] });
    expect(await locationFlowOf(prisma, { emitterId: EMETTEUR, readerId: VERROU, now })).toBe('flows');
    expect(await locationFlowOf(excluding, { emitterId: EMETTEUR, readerId: VERROU, now })).toBe('excluded');
  });

  it('un juge qui ne conclut pas : le fantôme coupe, VERROU compris', async () => {
    const { prisma } = ghostLockWorld();
    const failing = withFailingSettings(prisma, new Error('base injoignable'));
    const spared = { ...prisma, relationFeatureSetting: { ...prisma.relationFeatureSetting, findMany: (args: { where: Record<string, unknown> }) => ('bloodBundleAcceptedAt' in args.where ? failing.relationFeatureSetting.findMany(args as never) : prisma.relationFeatureSetting.findMany(args as never)) } } as unknown as PrismaClient;
    expect(await locationFlowOf(spared, { emitterId: EMETTEUR, readerId: VERROU, now })).toBe('excluded');
  });

  it('hors fantôme, rien ne change : l’Ami et le Sang sans accord reçoivent, la paire bloquée non', async () => {
    const { prisma } = ghostLockWorld({ ghost: false });
    const verdicts = await locationFlowAmong(prisma, { subjectId: EMETTEUR, subjectIs: 'emitter', otherIds: LECTEURS, now });
    expect([VERROU, SANS_ACCORD, AMI, MINEUR].every((reader) => verdicts.get(reader) === 'flows')).toBe(true);
    expect(verdicts.get(BLOQUE)).toBe('closed');
  });

  it('le canal : pour un lecteur hors verrou, « en fantôme » et « m’exclut » rendent le même verdict au même nombre de lectures', async () => {
    const ghost = countingReads(ghostLockWorld().prisma);
    const withdrawn = countingReads(ghostLockWorld({ ghost: false, settings: [{ ownerId: EMETTEUR, otherId: AMI, locationWithdrawnAt: new Date(T0 - 1_000) }] }).prisma);
    const seen = await Promise.all([ghost, withdrawn].map((world) => locationFlowAmong(world.prisma, { subjectId: AMI, subjectIs: 'reader', otherIds: [EMETTEUR], now })));
    expect(seen.map((verdicts) => verdicts.get(EMETTEUR))).toEqual(['excluded', 'excluded']);
    expect(ghost.reads.length).toBe(withdrawn.reads.length);
    expect([...ghost.reads].sort()).toEqual([...withdrawn.reads].sort());
  });
});

describe('forgetKnownPositionsAfterGhost — l’entrée en fantôme n’efface rien chez le Sang qui tient le verrou', () => {
  it('VERROU garde la dernière position connue ; tous les autres la perdent', async () => {
    const { prisma } = ghostLockWorld();
    const known = locationKnownInMemory();
    await Promise.all(LECTEURS.map((readerId) => rememberKnownPosition(known, { readerId, emitterId: EMETTEUR, position: POSITION })));
    await forgetKnownPositionsAfterGhost({ known, prisma }, EMETTEUR);
    const kept = await Promise.all(LECTEURS.map((reader) => knownPositionsOf(known, reader)));
    expect(LECTEURS.filter((_, index) => kept[index].length > 0)).toEqual([VERROU]);
  });

  it('un juge qui ne conclut pas : tout s’efface, VERROU compris', async () => {
    const { prisma } = ghostLockWorld();
    const known = locationKnownInMemory();
    await rememberKnownPosition(known, { readerId: VERROU, emitterId: EMETTEUR, position: POSITION });
    await forgetKnownPositionsAfterGhost({ known, prisma: withFailingSettings(prisma, new Error('base injoignable')) }, EMETTEUR);
    expect(await knownPositionsOf(known, VERROU)).toEqual([]);
  });
});
