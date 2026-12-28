// Le VRAI client généré : jest remplace `@meeshy/shared/prisma/client` par un double.
import { PrismaClient } from '../../../../../packages/shared/prisma/client/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const written: string[] = [];
jest.mock('../logger-enhanced', () => ({ enhancedLogger: { child: () => ({ error: (...args: unknown[]) => written.push(JSON.stringify(args)) }) } }));
import { GATEWAY_PRISMA_OPTIONS, logPrismaErrors, loggablePrismaError, withoutPrismaArguments } from '../prisma-error-log';

const SECRET = ['SCELLE', '}', 'DEK'].join('\n');
const source = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');

/** Une écriture que Prisma refuse avant tout réseau, une valeur secrète dans trois champs. */
async function refusedWrite(): Promise<Error> {
  const prisma = logPrismaErrors(new PrismaClient({ ...GATEWAY_PRISMA_OPTIONS, datasourceUrl: 'mongodb://127.0.0.1:1/aucune' }));
  return prisma.kernelItem
    .create({ data: { vaultId: 'a'.repeat(24), clientItemId: 'c', category: 'KEPT', encryptedManifest: SECRET, wrappedDek: SECRET, inconnu: SECRET } as never })
    .then(() => { throw new Error('aurait dû refuser'); }, (error: Error) => error);
}

describe('un journal ne recopie aucune valeur que Prisma a refusée', () => {
  it('ni celui de Prisma, ni celui d’une route : l’opération et la raison restent', async () => {
    const failure = await refusedWrite();
    const logged = loggablePrismaError(failure) as Error;

    expect(failure.name).toBe('PrismaClientValidationError');
    expect(failure.message).toContain('SCELLE');
    expect(written).toHaveLength(1);
    for (const text of [written[0]!, logged.message, logged.stack!]) {
      expect(text).not.toMatch(/SCELLE|DEK/);
      expect(text).toMatch(/kernelItem\.create/);
      expect(text).toContain('is missing');
    }
    expect(logged.name).toBe('PrismaClientValidationError');
  });

  it('laisse toute autre erreur telle quelle', () => {
    expect(withoutPrismaArguments('Unique constraint failed')).toBe('Unique constraint failed');
    expect(loggablePrismaError('texte')).toBe('texte');
  });

  it('la passerelle et les routes du Kernel les emploient', () => {
    expect(source('server.ts')).toContain('this.prisma = createGatewayPrisma();');
    expect(source('server.ts')).not.toContain('new PrismaClient(');
    expect(source('utils/gateway-prisma.ts')).toContain('logPrismaErrors(new PrismaClient(GATEWAY_PRISMA_OPTIONS))');
    expect(source('routes/me/kernel.ts')).toContain('const handle = kernelHandler(vaults);');
    expect(source('routes/me/kernel-http.ts')).toContain('loggablePrismaError(error)');
    ['routes/me/kernel.ts', 'routes/me/kernel-deposits.ts'].map(source).forEach((route) => {
      expect(route).toContain('kernelHandler(');
      expect(route).not.toMatch(/logger\.(error|warn)\(/);
    });
  });
});
