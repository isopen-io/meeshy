/**
 * Un dépôt dont la ligne ne s'écrit pas ne laisse rien sur le disque (#26476).
 *
 * Sans cela, chaque échec d'écriture abandonne l'original, sa vignette et ses
 * variantes : aucune ligne ne les nomme, donc aucun ménage ne les retrouve.
 *
 * Dans le doute, le fichier RESTE : une écriture peut rendre une erreur alors
 * que la ligne existe, et effacer ses octets perdrait la pièce.
 */
import { promises as fs } from 'fs';
import path from 'path';
import { enhancedLogger } from '../../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'UnrecordedDeposit' });

/** La table qui nomme le fichier : `messageAttachment` ou `postMedia`. */
type NamingTable = {
  findFirst(args: { where: { filePath: string }; select: { id: true } }): PromiseLike<{ id: string } | null>;
};

export type Deposit = {
  /** À appeler AVANT d'écrire le fichier : une copie interrompue est retirée aussi. */
  readonly placed: (absolutePath: string) => void;
  /** Écrit la ligne qui nomme `storedPath` ; une fois écrite, plus rien n'efface ses fichiers. */
  readonly record: <Row>(table: NamingTable, storedPath: string, create: () => PromiseLike<Row>) => Promise<Row>;
};

const UUID_AT_END = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Les rendus portent le nom du dépôt en préfixe ; seul un nom terminé par un UUID désigne ce dépôt et lui seul. */
async function removeWithRenditions(absolutePath: string): Promise<void> {
  const { dir, name, base } = path.parse(absolutePath);
  const files = UUID_AT_END.test(name)
    ? (await fs.readdir(dir)).filter((file) => file.startsWith(name))
    : [base];
  await Promise.all(files.map((file) => fs.rm(path.join(dir, file), { force: true })));
}

async function isNamed(table: NamingTable, storedPath: string): Promise<boolean> {
  try {
    return (await table.findFirst({ where: { filePath: storedPath }, select: { id: true } })) !== null;
  } catch {
    return true;
  }
}

export async function withDeposit<Result>(run: (deposit: Deposit) => Promise<Result>): Promise<Result> {
  const files: string[] = [];
  let named = async (): Promise<boolean> => false;
  try {
    return await run({
      placed: (absolutePath) => { files.push(absolutePath); },
      record: async (table, storedPath, create) => {
        named = () => isNamed(table, storedPath);
        const row = await create();
        named = async () => true;
        return row;
      },
    });
  } catch (error) {
    if (files.length > 0 && !(await named())) {
      await Promise.all(files.map(removeWithRenditions)).catch((cause: unknown) => {
        logger.warn('Unrecorded deposit cleanup failed', { files: files.length, reason: cause instanceof Error ? cause.message : 'unknown' });
      });
    }
    throw error;
  }
}
