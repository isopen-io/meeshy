/**
 * L'adresse NUE d'un sticker de bibliothèque (#23143, relecture G3b) : par chemin, sa ligne le juge. Un
 * sticker retiré par la modération, ou dont la ligne a disparu avec le compte, ne se sert plus.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { resolveFileRouteVerdict, type FileRouteVerdictPrisma } from '../fileRouteVerdict';

const KEY = 'stickers/65f0c0ffee0000000000a11c/0b0e8d2c-1d3c-4b6e-9a10-6f1ad3c2f001.webp';
const NOW = new Date('2026-12-11T10:00:00Z');

function prismaWith(row: { moderationHiddenAt: Date | null } | null, withLibrary = true) {
  /* Le double DÉCLARE l'argument que la production lui passe : sans lui, `toHaveBeenCalledWith` est typé
     « 0 argument attendu » (TS2554) et le cliquet de typecheck des tests (#6160, gate A) le compte. */
  const findFirst = jest.fn(async (_args: { readonly where: unknown; readonly select: unknown }) => row);
  const prisma = {
    messageAttachment: { findMany: jest.fn(async () => []), findUnique: jest.fn(async () => null) },
    message: { findMany: jest.fn(async () => []) },
    ...(withLibrary ? { userSticker: { findFirst } } : {}),
  } as unknown as FileRouteVerdictPrisma;
  return { prisma, findFirst };
}

describe('resolveFileRouteVerdict — un sticker de bibliothèque', () => {
  it('sert, comme avant, le fichier d’un sticker que la modération n’a pas retiré', async () => {
    const { prisma, findFirst } = prismaWith({ moderationHiddenAt: null });

    expect(await resolveFileRouteVerdict(KEY, prisma, NOW)).toEqual({ kind: 'not-an-attachment' });
    expect(findFirst).toHaveBeenCalledWith({ where: { filePath: KEY }, select: { moderationHiddenAt: true } });
  });

  it('ne sert plus un sticker retiré par la modération', async () => {
    expect(await resolveFileRouteVerdict(KEY, prismaWith({ moderationHiddenAt: NOW }).prisma, NOW)).toEqual({ kind: 'gone' });
  });

  it('ne sert plus un fichier dont la ligne a disparu', async () => {
    expect(await resolveFileRouteVerdict(KEY, prismaWith(null).prisma, NOW)).toEqual({ kind: 'gone' });
  });

  it('juge aussi la clé écrite avec une barre initiale', async () => {
    const { prisma, findFirst } = prismaWith({ moderationHiddenAt: NOW });

    expect(await resolveFileRouteVerdict(`/${KEY}`, prisma, NOW)).toEqual({ kind: 'gone' });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { filePath: KEY } }));
  });

  it('refuse quand la bibliothèque n’est pas joignable (fail-closed)', async () => {
    expect(await resolveFileRouteVerdict(KEY, prismaWith({ moderationHiddenAt: null }, false).prisma, NOW)).toEqual({ kind: 'gone' });
  });

  it('ne touche pas un fichier de pack de stickers', async () => {
    const { prisma, findFirst } = prismaWith(null);

    expect(await resolveFileRouteVerdict('sticker-packs/abc/un.webp', prisma, NOW)).toEqual({ kind: 'not-an-attachment' });
    expect(findFirst).not.toHaveBeenCalled();
  });
});
