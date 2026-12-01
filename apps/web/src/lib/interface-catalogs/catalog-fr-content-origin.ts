const frContentOrigin = {
  'bubble.meta.externalOrigin': 'Contenu externe',
} as const;

export type ContentOriginCatalogSlice = Readonly<Record<keyof typeof frContentOrigin, string>>;

export default frContentOrigin;
