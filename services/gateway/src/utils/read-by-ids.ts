/**
 * Prisma traduit `in` en une disjonction : 1 000 identifiants envoyés d'un coup coûtent 370 ms,
 * les mêmes en dix paquets 45 (mesuré, #26459). Un paquet qui échoue fait échouer la lecture.
 */
const IDS_PER_READ = 100;

export async function readByIds<T>(
  ids: readonly string[],
  read: (slice: string[]) => Promise<readonly T[]>,
): Promise<readonly T[]> {
  const from = async (start: number, rows: readonly T[]): Promise<readonly T[]> => {
    if (start >= ids.length) return rows;
    const slice = await read(ids.slice(start, start + IDS_PER_READ));
    return from(start + IDS_PER_READ, [...rows, ...slice]);
  };
  return from(0, []);
}
