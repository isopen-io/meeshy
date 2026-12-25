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
