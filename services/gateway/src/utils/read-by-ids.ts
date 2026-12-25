/**
 * Prisma traduit `in` en une suite d'égalités, que MongoDB planifie puis évalue une à une pour chaque
 * document : le coût croît comme le CARRÉ de la liste. Mesuré, 1 000 identifiants : 1,6 s de processeur
 * d'un coup, 0,2 s en dix fois cent (#26456, #26459).
 */
const IDS_PER_READ = 100;

/** Ces identifiants en parts, une lecture chacune. Aucun identifiant, aucune part. */
export const idParts = (ids: readonly string[]): string[][] =>
  Array.from({ length: Math.ceil(ids.length / IDS_PER_READ) }, (_, part) => ids.slice(part * IDS_PER_READ, (part + 1) * IDS_PER_READ));

/** Les lignes de ces identifiants, une part après l'autre. Une part qui échoue fait échouer la lecture. */
export async function readByIds<T>(ids: readonly string[], read: (part: string[]) => Promise<readonly T[]>): Promise<readonly T[]> {
  const rows: T[][] = [];
  for (const part of idParts(ids)) rows.push([...(await read(part))]);
  return rows.flat();
}

/** Combien de lignes répondent, une part d'identifiants après l'autre. */
export const countByIds = async (ids: readonly string[], count: (part: string[]) => Promise<number>): Promise<number> =>
  (await readByIds(ids, async (part) => [await count(part)])).reduce((total, some) => total + some, 0);

/** Les `window` lignes les plus récentes de ces identifiants. `read` rend, pour sa part, ses `window` plus récentes. */
export async function newestByIds<T extends { readonly createdAt: Date }>(ids: readonly string[], window: number, read: (part: string[]) => Promise<readonly T[]>): Promise<T[]> {
  const rows = await readByIds(ids, read);
  return [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, window);
}
