import type { StickerInstantData } from './sticker-catalogue';

/**
 * LA VUE DES INSTANTS, RANGÉE PAR DONNÉE (#23220). Un appui long sur le sticker
 * de la barre ouvre tous les Instants en onglets : chaque onglet réunit ceux qui
 * écrivent la même sorte de donnée, et sa bande montre les champs qu'ils
 * attendent, préremplis et modifiables. Les onglets se DÉRIVENT des champs que
 * chaque Instant attend : un onglet sans Instant n'existe pas.
 *
 * Miroir Swift : `StickerInstantTab` (`packages/MeeshySDK/Sources/MeeshySDK/Stickers/StickerInstantTab.swift`).
 */
export const STICKER_INSTANT_TABS = ['heure', 'date', 'lieu', 'distance', 'meteo', 'niveau', 'texte'] as const;
export type StickerInstantTab = (typeof STICKER_INSTANT_TABS)[number];

/**
 * LE PLAFOND D'UN STICKER INSTANT : il porte au plus TROIS données (#23432),
 * qu'il soit un Mee, un Meo ou un sticker vivant, et la donnée qu'un événement
 * met à jour compte parmi les trois. Miroir Swift : `StickerInstantOffer.maxData`.
 */
export const STICKER_INSTANT_MAX_DATA = 3;

/** Les champs de la bande, dans l'ordre où elle les présente : ce que l'auteur saisit ou que l'appareil lit. */
export const STICKER_INSTANT_FIELDS = [
  'heure', 'moment', 'date', 'duree', 'saison', 'meteo', 'temperature', 'lieu', 'distance', 'pas',
  'batterie', 'appareil', 'tension', 'texte', 'reference',
] as const satisfies readonly StickerInstantData[];
export type StickerInstantField = (typeof STICKER_INSTANT_FIELDS)[number];

const isField = (datum: StickerInstantData): datum is StickerInstantField =>
  (STICKER_INSTANT_FIELDS as readonly StickerInstantData[]).includes(datum);

/** Le champ qui écrit une donnée : une donnée sans champ à elle (événement, jeu, musique…) s'écrit en mots. */
export const stickerInstantFieldOf = (datum: StickerInstantData): StickerInstantField =>
  isField(datum) ? datum : 'texte';

const TAB_OF_FIELD: Readonly<Record<StickerInstantField, StickerInstantTab>> = {
  heure: 'heure', duree: 'heure', moment: 'heure',
  date: 'date', saison: 'date',
  lieu: 'lieu',
  distance: 'distance',
  meteo: 'meteo', temperature: 'meteo',
  pas: 'niveau', batterie: 'niveau', appareil: 'niveau', tension: 'niveau',
  texte: 'texte', reference: 'texte',
};

export const stickerInstantTabOf = (datum: StickerInstantData): StickerInstantTab =>
  TAB_OF_FIELD[stickerInstantFieldOf(datum)];

/**
 * Le champ qu'une plaque d'Instant du catalogue écrit EN PETIT sous sa valeur :
 * la date sous l'heure, la température sous la météo… Un message n'en a pas.
 */
const COMPANION_OF_FIELD: Readonly<Partial<Record<StickerInstantField, StickerInstantField>>> = {
  heure: 'date', duree: 'heure', date: 'heure', saison: 'date',
  meteo: 'temperature', temperature: 'meteo',
  lieu: 'date', distance: 'lieu', pas: 'date',
  batterie: 'appareil', appareil: 'batterie',
  tension: 'date',
  moment: 'heure',
};

export const stickerInstantCompanionOf = (datum: StickerInstantData): StickerInstantField | undefined =>
  COMPANION_OF_FIELD[stickerInstantFieldOf(datum)];

/**
 * Les emplacements que la PLAQUE d'un Instant du catalogue écrit, au fil
 * (`MessageSticker.slots`) : `haut` nomme la donnée, `grand` la porte, `petit`
 * porte son compagnon. Un lecteur qui ne les connaît pas voit l'image jointe,
 * plaque comprise.
 */
export const STICKER_INSTANT_PLATE_SLOTS = ['instant.haut', 'instant.grand', 'instant.petit'] as const;
export type StickerInstantPlateSlot = (typeof STICKER_INSTANT_PLATE_SLOTS)[number];
