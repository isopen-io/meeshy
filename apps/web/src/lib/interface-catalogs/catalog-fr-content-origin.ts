const frContentOrigin = {
  'bubble.meta.externalOrigin': 'Contenu externe',
  'media.audio.kind.file': 'Fichier audio',
  'media.audio.kind.talkie': 'Talkie · pas entendu en direct',
  'media.audio.kind.voicemail': 'Message après un appel manqué',
} as const;

export type ContentOriginCatalogSlice = Readonly<Record<keyof typeof frContentOrigin, string>>;

export default frContentOrigin;
