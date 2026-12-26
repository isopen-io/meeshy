/** Un double de `prisma.message.aggregateRaw` pour `newestPieces` : ces pièces, déjà rangées, une fenêtre après l'autre. */
type Stage = { readonly $skip?: number; readonly $limit?: number };

export const designatedPieces = (ids: readonly string[]) => async ({ pipeline }: { readonly pipeline: readonly Stage[] }) => {
  const skip = pipeline.find((stage) => stage.$skip !== undefined)?.$skip ?? 0;
  const limit = pipeline.find((stage) => stage.$limit !== undefined)?.$limit ?? ids.length;
  return ids.slice(skip, skip + limit).map((id) => ({ _id: { $oid: id } }));
};
