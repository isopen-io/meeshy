/** Un double de `prisma.message.aggregateRaw` pour `newestPieces` : ces pièces, déjà rangées, une fenêtre après l'autre. */
type Stage = { readonly $limit?: number };

const startOfYear = Date.UTC(2026, 0, 1);

/** La fenêtre reprend après la pièce que nomme la clause « plus ancienne que ». */
const firstOlder = (ids: readonly string[], pipeline: readonly Stage[]): number => {
  const seen = /"\$lt":\{"\$oid":"([^"]+)"\}/.exec(JSON.stringify(pipeline))?.[1];
  return seen === undefined ? 0 : ids.indexOf(seen) + 1;
};

export const designatedPieces = (ids: readonly string[]) => async ({ pipeline }: { readonly pipeline: readonly Stage[] }) => {
  const start = firstOlder(ids, pipeline);
  const limit = pipeline.find((stage) => stage.$limit !== undefined)?.$limit ?? ids.length;
  return ids.slice(start, start + limit).map((id, rank) => ({
    _id: { $oid: id },
    createdAt: { $date: new Date(startOfYear - (start + rank) * 1000).toISOString() },
  }));
};
