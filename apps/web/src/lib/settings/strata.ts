/**
 * **LES RÉGLAGES EN DEUX STRATES** (#18593) — miroir de `SettingsLayout.swift`
 * (#18589). En haut, ce qui se touche souvent dans la vie de Meeshy ; sous UN
 * pli « Annexes », ce qu'on ouvre une fois par an ; en pied, la session puis la
 * suppression du compte, seule et en dernier. L'ordre du tableau est l'ordre de
 * l'écran.
 *
 * Les blocs iOS sans destination web (Transcription, Aide) n'y sont pas : une
 * rangée n'existe que si elle mène quelque part (loi 4). Ce qui RENSEIGNE
 * (favoris, publications enregistrées, mes sons, Ma Légende, statistiques) vit
 * au Profil, jamais ici.
 *
 * « Messages » (#22911, D4 #22886) porte les réponses suggérées dans la vie de
 * Meeshy, juste après l'apparence, comme iOS : un réglage qu'il faudrait
 * chercher sous le pli coûte autant qu'un réglage absent.
 */
export type SettingsStratum = 'life' | 'annex' | 'footer';

export type SettingsBlockId =
  | 'account'
  | 'notifications'
  | 'agent'
  | 'appearance'
  | 'messages'
  | 'voice'
  | 'media'
  | 'interfaceFeatures'
  | 'dataStorage'
  | 'about'
  | 'session'
  | 'deleteAccount';

export type SettingsBlock = { readonly id: SettingsBlockId; readonly stratum: SettingsStratum };

export const SETTINGS_BLOCKS: readonly SettingsBlock[] = [
  { id: 'account', stratum: 'life' },
  { id: 'notifications', stratum: 'life' },
  { id: 'agent', stratum: 'life' },
  { id: 'appearance', stratum: 'life' },
  { id: 'messages', stratum: 'life' },
  { id: 'voice', stratum: 'life' },
  { id: 'media', stratum: 'life' },
  { id: 'interfaceFeatures', stratum: 'annex' },
  { id: 'dataStorage', stratum: 'annex' },
  { id: 'about', stratum: 'annex' },
  { id: 'session', stratum: 'footer' },
  { id: 'deleteAccount', stratum: 'footer' },
];

export const settingsBlocksIn = (stratum: SettingsStratum): readonly SettingsBlock[] => SETTINGS_BLOCKS.filter((block) => block.stratum === stratum);

/** Les `data-setting` des bascules qui vivent sous le pli : les désigner par l'adresse (`?reglage=`) le déplie. */
export const ANNEX_SETTINGS: readonly string[] = ['deviceTranslation'];

/** L'état du pli une fois un réglage désigné : il se déplie pour une annexe et ne se replie jamais de lui-même. */
export const annexUnfoldedFor = (current: boolean, requested: string | null): boolean =>
  current || (requested !== null && ANNEX_SETTINGS.includes(requested));
