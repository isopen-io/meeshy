import type { GameBlock } from '@meeshy/shared/types/game';
import { gameAttention, type GameAttention } from '@meeshy/shared/utils/game/attention';
import type { FlameFormKey } from '@meeshy/shared/utils/game/flame';
import type { GloryDivision5, GloryRankOrMythic } from '@meeshy/shared/utils/game/glory';
import type { LeagueKey } from '@meeshy/shared/utils/game/league';
import type { LevelTierKey } from '@meeshy/shared/utils/game/levels';
import { TREASURY_TIERS, type TreasuryTierKey } from '@meeshy/shared/utils/game/treasury';

import { formatGameCompact, formatGameNumber, translateGame, translateGameOrdinal, translateGamePlural } from '@/lib/i18n-game-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';


import { boundedPercent, levelTierName, pointsLabel, rankLabel, servedDivision, standingLabel, shownRank, type ShownRank } from './game-copy';
import { leagueName } from './game-copy-v2';
import { capOpener, shownLevelOf, sparksReading } from '@/lib/game/ladder';

/**
 * LA BANNIÈRE DU JOUEUR (#9494, conception XIII.1) — ce que le bandeau du haut
 * montre quand aucun appel ni aucun audio ne l'occupe. Ordre FIXE, du début à
 * la fin, en une rangée de 48 px (#11125) : EN TÊTE le blason du rang, sa jauge
 * de Gloire et ce qui manque pour le rang suivant — devenir Légende est l'objet
 * du jeu (#17394, #19705) — ; puis l'anneau et la jauge des étincelles ; au
 * milieu la Flamme et les Meeshes, la mission du jour, le contenant de
 * l'Héritage (#17437) et la ligue.
 *
 * SEULEMENT CE QUI A DU SENS : un élément sans donnée vaut `null` et ne se
 * dessine pas — jamais un zéro, un tiret ou une case vide ; sans AUCUNE donnée,
 * pas de bandeau du tout (`playerBannerModel` rend `null`). Un joueur au niveau
 * 1 n'a que ses points ; l'anneau et la jauge paraissent au niveau 2, le
 * trésor à la première Meesh gardée, le rang à la première Gloire, la ligue au
 * consentement (avec un groupe), la Flamme quand elle brûle.
 *
 * Le modèle ne calcule rien : il LIT le bloc `game` servi (le cache d'abord).
 */
export type PlayerBannerLevel = {
  readonly level: number;
  readonly progress: number;
  readonly prestige: number;
  /** `null` au plafond que le rang ouvre (ou devant un ancien serveur, au niveau 100) : plus rien ne manque. */
  readonly nextLevel: number | null;
  readonly pointsToNext: number | null;
  /** Le rang qui lève le plafond atteint (#9688) — `null` quand rien ne bloque. */
  readonly opener: 'ambassadeur' | 'oracle' | null;
};

/**
 * LE RANG ET SA GLOIRE (#11125, porteur 2026-10-20) — le rang se lit comme le niveau : le total de Gloire, la marche dans la
 * division (`progress`) et ce qui manque pour le rang suivant (`gloryMissing`, `next`), LUS dans le bloc `glory` servi.
 * `next === null` (Légende I, Mythe) : plus de suite, le bandeau ne montre que la Gloire.
 */
export type PlayerBannerRank = ShownRank & {
  readonly glory: number;
  readonly progress: number;
  readonly gloryMissing: number | null;
  readonly next: { readonly rank: GloryRankOrMythic; readonly division: GloryDivision5 | null } | null;
};

/** La rangée compacte (48 px) ou la disposition grand texte, où trophées et saison restent (#11125). */
export type PlayerBannerLayout = 'compact' | 'large';

export type PlayerBannerModel = {
  /** La couleur du palier : la teinte du fond et du filigrane, même sans détail de niveau. */
  readonly tier: LevelTierKey;
  /** `null` au niveau 1 : il n'y a encore rien à détailler (ni anneau, ni jauge). */
  readonly level: PlayerBannerLevel | null;
  /** Les ÉTINCELLES en poche (porteur, 2026-10-16) ; `null` quand le joueur n'en a aucune. */
  readonly points: number | null;
  readonly meeshes: number | null;
  /** Le rang servi : la division V..I (ou héritée), la place du Mythe, sa Gloire et ce qui manque pour le suivant. */
  readonly rank: PlayerBannerRank | null;
  readonly league: { readonly league: LeagueKey; readonly place: number } | null;
  readonly flame: { readonly form: FlameFormKey; readonly days: number } | null;
  /** Les trophées gagnés (porteur, 2026-10-16) ; `null` quand il n'y en a aucun. */
  readonly trophies: number | null;
  /** Les missions du jour, quand elles sont ouvertes et tirées : faites sur total. */
  readonly missions: { readonly done: number; readonly total: number } | null;
  /** Les étoiles de la saison ouverte ; `null` hors saison. */
  readonly season: { readonly stars: number } | null;
  /** Le contenant de l'Héritage, de la Bourse à la Réserve (#17437) ; `null` sans Meesh gardée. */
  readonly treasury: TreasuryTierKey | null;
  /**
   * L'Offrande prête et la Flamme à risque, lues du bloc servi (#17796) — jamais une pièce : un signal que le bandeau
   * et le menu posent sur ce qu'ils montrent déjà. Il ne fait naître aucun bandeau.
   */
  readonly attention: GameAttention;
};

const BURNING: ReadonlySet<GameBlock['flame']['status']> = new Set(['lit', 'at-risk', 'covered']);

/**
 * LA LOI DU BANDEAU (#9536, directive porteur 2026-10-06) — une seule fonction
 * décide ce qui a du sens, un témoin par règle :
 *
 *   · toutes les données à zéro ⇒ `null` : AUCUN bandeau, même avec un Rêve
 *     du jour ou une saison ouverte ;
 *   · pas de points ⇒ pas de total ; niveau 1 ⇒ pas de détail de niveau (le
 *     Prestige redonne un niveau 1 qui a un passé : son anneau reste) ;
 *   · pas de Meeshes ⇒ pas de Meeshes ; pas de Gloire ⇒ pas de blason ; pas de
 *     ligue ⇒ pas de ligue ; pas de Flamme ⇒ pas de Flamme.
 */
export function playerBannerModel(game: GameBlock): PlayerBannerModel | null {
  const { glory, treasury, flame, league } = game;
  const level = shownLevelOf(game.level);
  const atTop = level.nextThreshold === null;
  const detailed = level.level > 1 || level.prestige > 0;
  const model: PlayerBannerModel = {
    tier: level.tier,
    level: detailed
      ? {
          level: level.level,
          progress: atTop ? 1 : level.progress,
          prestige: level.prestige,
          nextLevel: atTop ? null : level.level + 1,
          pointsToNext: atTop ? null : level.pointsToNext,
          opener: capOpener(level),
        }
      : null,
    // La POCHE d'étincelles (pas la base du niveau, qui est le cycle) ; l'ancien score devant un serveur antérieur.
    points: sparksReading(game.level).pocket > 0 ? sparksReading(game.level).pocket : null,
    meeshes: treasury.held > 0 ? treasury.held : null,
    rank: glory.glory > 0 ? bannerRank(glory) : null,
    league: league?.access === 'open' && league.current !== null ? { league: league.current.league, place: league.current.rank } : null,
    flame: BURNING.has(flame.status) && flame.form !== null && flame.days > 0 ? { form: flame.form, days: flame.days } : null,
    trophies: (game.trophies?.items.length ?? 0) > 0 ? (game.trophies?.items.length ?? 0) : null,
    missions: game.missions.items.length > 0 ? { done: game.missions.items.filter((m) => m.completedAt !== null).length, total: game.missions.items.length } : null,
    season: game.season === null || game.season === undefined ? null : { stars: game.season.stars },
    treasury: treasury.held > 0 ? treasury.tier : null,
    attention: gameAttention(game, { hidden: false }),
  };
  return hasAnything(model) ? model : null;
}

const bannerRank = (glory: GameBlock['glory']): PlayerBannerRank => ({
  ...shownRank(glory),
  glory: glory.glory,
  progress: glory.progress,
  gloryMissing: glory.next === null ? null : glory.gloryMissing,
  next: glory.next === null ? null : { rank: glory.next.rank, division: servedDivision(glory.next) },
});

/**
 * Le rang dit en entier : « Conteur III, 3 400 Gloire, encore 1 200 vers Conteur II » ; sans suite (Légende I, Mythe), le
 * nom et la Gloire seule.
 */
const rankSentence = (rank: PlayerBannerRank, language: InterfaceLanguage): string => {
  const count = (value: number): string => formatGameNumber(language, value);
  const parts = [
    standingLabel(rank, language),
    translateGame(language, 'game.banner.glory', { glory: count(rank.glory) }),
    rank.next === null || rank.gloryMissing === null
      ? null
      : translateGame(language, 'game.banner.glory_missing', { glory: count(rank.gloryMissing), rank: rankLabel(rank.next.rank, rank.next.division, language) }),
  ];
  return parts.filter((part): part is string => part !== null).join(translateGame(language, 'game.banner.separator'));
};

/**
 * Le nom du contenant, lu dans UNE clé qui porte les six noms dans l'ordre des paliers (`TREASURY_TIERS`) : six clés
 * pesaient trop dans la partie « banner » du catalogue, bornée par `budgets.json`.
 */
const treasuryTierName = (tier: TreasuryTierKey, language: InterfaceLanguage): string =>
  translateGame(language, 'game.banner.treasury.tiers').split('|')[TREASURY_TIERS.findIndex(({ key }) => key === tier)] ?? '';

/** « Héritage : Coffre » — le contenant dit par son nom. */
const treasurySentence = (model: PlayerBannerModel, language: InterfaceLanguage): string | null =>
  model.treasury === null ? null : translateGame(language, 'game.banner.link.treasury', { tier: treasuryTierName(model.treasury, language) });

/** Le Rêve du jour et la saison existent pour TOUT compte : ils accompagnent un bandeau, ils n'en font jamais naître un (#26821, comme iOS et Android). */
const hasAnything = (model: PlayerBannerModel): boolean =>
  model.level !== null || model.points !== null || model.meeshes !== null || model.rank !== null || model.league !== null || model.flame !== null || model.trophies !== null;

/** « 4e », « 4th », « 4. » — la place dans le groupe de ligue. */
export const leaguePlace = (place: number, language: InterfaceLanguage = currentInterfaceLanguage()): string =>
  translateGameOrdinal(language, 'game.banner.place', place);

/**
 * Ce que lit un lecteur d'écran, en UNE phrase et dans l'ordre de la bannière (#11125, #19705) : « Conteur III, 3 400
 * Gloire, 1 200 de gloire jusqu'à Conteur II, Ta lumière au niveau 34, Éclat, 78 % vers le 35, Flamme 23 jours, 12 Meeshes, Rêve : 2 sur 3,
 * joute de Jade 4e ». Trophées et saison ne sont dits que dans la disposition grand texte, la seule qui les montre. Ce qui
 * n'existe pas ne se dit pas.
 */
export function playerBannerLabel(model: PlayerBannerModel, language: InterfaceLanguage = currentInterfaceLanguage(), layout: PlayerBannerLayout = 'compact'): string {
  const count = (value: number): string => formatGameNumber(language, value);
  const { level } = model;
  const large = layout === 'large';
  const parts: readonly (string | null)[] = [
    model.rank === null ? null : rankSentence(model.rank, language),
    level === null ? null : translateGame(language, 'game.banner.light', { level: count(level.level) }),
    level === null ? null : levelTierName(model.tier, language),
    level === null
      ? null
      : level.nextLevel === null
        ? level.opener === null
          ? translateGame(language, 'game.banner.top')
          : translateGame(language, 'game.banner.capped', { rank: translateGame(language, `game.rank.${level.opener}`) })
        : translateGame(language, 'game.banner.to_next', {
            percent: count(Math.floor(boundedPercent(level.progress * 100))),
            level: count(level.nextLevel),
          }),
    level !== null || model.points === null ? null : pointsLabel(model.points, language),
    model.flame === null ? null : translateGame(language, 'game.banner.flame', { days: translateGamePlural(language, 'game.days', model.flame.days) }),
    model.meeshes === null ? null : translateGamePlural(language, 'game.meeshes', model.meeshes),
    model.missions === null ? null : translateGame(language, 'game.banner.link.missions', { done: count(model.missions.done), total: count(model.missions.total) }),
    model.attention.chestReady ? translateGame(language, 'game.banner.offering.ready') : null,
    treasurySentence(model, language),
    model.league === null
      ? null
      : translateGame(language, 'game.banner.league', { league: leagueName(model.league.league, language), place: leaguePlace(model.league.place, language) }),
    !large || model.trophies === null ? null : translateGame(language, 'game.banner.link.trophies', { count: count(model.trophies) }),
    !large || model.season === null ? null : translateGame(language, 'game.banner.link.season', { stars: count(model.season.stars) }),
  ];
  return parts.filter((part): part is string => part !== null).join(translateGame(language, 'game.banner.separator'));
}

/**
 * LES NOMS ACCESSIBLES, PIÈCE PAR PIÈCE (porteur, 2026-10-16) : le bandeau n'est plus UN lien vers le Niveau mais une rangée
 * de liens, chacun vers sa fiche — le lecteur d'écran entend donc un nom par pièce. Une pièce absente n'a pas de nom.
 */
export type PlayerBannerPieceLabels = {
  readonly level: string | null;
  /** Les étincelles et la marche vers le niveau suivant (ou le sommet). */
  readonly sparks: string | null;
  readonly meesh: string | null;
  readonly rank: string | null;
  readonly league: string | null;
  readonly flame: string | null;
  readonly trophies: string | null;
  readonly missions: string | null;
  readonly season: string | null;
  readonly treasury: string | null;
  /** L'Offrande prête, qui s'ouvre sur place (#18199) ; `null` quand elle ne l'est pas. */
  readonly offering: string | null;
};

export function playerBannerPieceLabels(model: PlayerBannerModel, language: InterfaceLanguage = currentInterfaceLanguage()): PlayerBannerPieceLabels {
  const count = (value: number): string => formatGameNumber(language, value);
  const { level } = model;
  const separator = translateGame(language, 'game.banner.separator');
  const join = (parts: readonly (string | null)[]): string | null => {
    const kept = parts.filter((part): part is string => part !== null);
    return kept.length === 0 ? null : kept.join(separator);
  };
  const march =
    level === null
      ? null
      : level.nextLevel === null
        ? level.opener === null
          ? translateGame(language, 'game.banner.top')
          : translateGame(language, 'game.banner.capped', { rank: translateGame(language, `game.rank.${level.opener}`) })
        : translateGame(language, 'game.banner.to_next', {
            percent: count(Math.floor(boundedPercent(level.progress * 100))),
            level: count(level.nextLevel),
          });
  return {
    level: level === null ? null : join([translateGame(language, 'game.banner.light', { level: count(level.level) }), levelTierName(model.tier, language)]),
    sparks: join([model.points === null ? null : translateGame(language, 'game.banner.link.sparks', { points: count(model.points) }), march]),
    meesh: model.meeshes === null ? null : translateGame(language, 'game.banner.link.meesh', { count: count(model.meeshes) }),
    rank: model.rank === null ? null : rankSentence(model.rank, language),
    league:
      model.league === null
        ? null
        : translateGame(language, 'game.banner.league', { league: leagueName(model.league.league, language), place: leaguePlace(model.league.place, language) }),
    flame: model.flame === null ? null : translateGame(language, 'game.banner.flame', { days: translateGamePlural(language, 'game.days', model.flame.days) }),
    trophies: model.trophies === null ? null : translateGame(language, 'game.banner.link.trophies', { count: count(model.trophies) }),
    missions: model.missions === null ? null : translateGame(language, 'game.banner.link.missions', { done: count(model.missions.done), total: count(model.missions.total) }),
    season: model.season === null ? null : translateGame(language, 'game.banner.link.season', { stars: count(model.season.stars) }),
    treasury: treasurySentence(model, language),
    offering: model.attention.chestReady ? translateGame(language, 'game.banner.offering.open') : null,
  };
}

/** « Offrande ouverte : +40 étincelles » — ce que le bandeau annonce, quelques secondes, à la place de la pièce (#18199). */
export const offeringRewardLabel = (points: number, language: InterfaceLanguage = currentInterfaceLanguage()): string =>
  translateGamePlural(language, 'game.banner.offering.opened', points);

/** Le seuil du chiffre compact du bandeau : plein en dessous, compact à partir de lui. */
const COMPACT_FROM = 10_000;

/**
 * LE CHIFFRE COURT DU BANDEAU (porteur 2026-10-20, #11125) — ce que les lignes visibles « 5 543 vers Passeur II », « 12,3 k vers le 62 » et « Gloire N »
 * écrivent : le chiffre plein sous 10 000, compact dès 10 000 (une décimale au plus). Les phrases lues gardent le plein.
 */
export const bannerShortCount = (value: number, language: InterfaceLanguage = currentInterfaceLanguage()): string =>
  value >= COMPACT_FROM ? formatGameCompact(language, value) : formatGameNumber(language, value);

/** Le texte ordinaire du navigateur, en pixels : la taille de la racine qu'on compare. */
const ORDINARY_TEXT_PX = 16;
/** Entre XXL (21/17 ≈ 1,24) et xxxLarge (23/17 ≈ 1,35) de Dynamic Type : « au-delà de XXL ». */
const LARGE_TEXT_SCALE = 1.3;

/**
 * Le texte est-il très grand ? (#9494) — vrai quand la racine dépasse XXL :
 * la jauge passe alors sous l'anneau au lieu de s'écraser à côté. Le web lit
 * la taille de la racine (`getComputedStyle(document.documentElement)`), que
 * le réglage de texte du navigateur, de l'OS et de la coque Android font
 * varier ; une valeur illisible est la disposition ordinaire.
 */
export const isLargeText = (rootFontPx: number): boolean =>
  Number.isFinite(rootFontPx) && rootFontPx / ORDINARY_TEXT_PX >= LARGE_TEXT_SCALE;
