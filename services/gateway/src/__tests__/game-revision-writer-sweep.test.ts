/**
 * Balayage des ÉCRIVAINS de l'état du jeu (#10918, #22730).
 *
 * `User.gameRevision` ordonne les trois sources qui servent l'état du jeu à un
 * client (`GET /me/engagement`, la réponse de frappe, `game:updated`), et le
 * client applique une révision ÉGALE (`>=`). Une écriture qui change le bloc
 * servi sans faire monter la révision laisse donc deux lectures de même
 * révision différer : la plus ancienne, arrivée la dernière, repeint la plus
 * récente. #10912 a gravé la révision dans les écrivains principaux ; les
 * autres entraient sans que personne ne leur pose la question.
 *
 * Ce cliquet fige les fichiers de production qui ÉCRIVENT un modèle que le bloc
 * `game` sert, chacun dans une colonne :
 *
 *  - `grave` : il grave la révision — sa marque est vérifiée ;
 *  - `raison` : il ne la grave pas, et dit pourquoi c'est juste ;
 *  - `dette` : il ne la grave pas encore, et l'issue qui le soldera est nommée.
 *
 * Un écrivain nouveau le fait tomber, et sa question au lot suivant est :
 * **et celui-là, il grave ?** Une dette qui se met à graver le fait tomber
 * aussi : elle doit changer de colonne, sans quoi l'inventaire mentirait sur
 * l'état. La marque prouve qu'une gravure est branchée dans le fichier, pas
 * qu'elle couvre chaque écriture — les témoins de chaque service le font.
 *
 * Ce qu'il ne voit pas, écrit pour ne pas se relire comme une garde complète :
 * les écritures des colonnes de jeu de `User` (la table est écrite partout, et
 * la plupart de ses écrivains ne touchent pas au jeu), et les écritures par
 * commande brute (`$runCommandRaw`) sur une collection du bloc — mesuré le
 * 2026-12-07 : aucune n'existe hors de `User`.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const SRC_ROOT = join(__dirname, '..');

const GAME_BLOCK_MODELS = [
  'dailyMission',
  'gameDay',
  'meeshLedger',
  'gloryLedger',
  'gameProfile',
  'gameDuo',
  'gameDuoSlot',
  'leagueMembership',
  'leagueGroupWeek',
  'leaguePseudonym',
  'gameWeekPoints',
  'gameSeason',
  'gameTrophy',
  'atlasStamp',
  'gamePhotoMoment',
  'mythicSeat',
  'mythicEdition',
  'engagementCounter',
  'engagementMilestone',
  'engagementActStreak',
  'gameGroupChallenge',
  'gameGroupChallengePart',
] as const;

const WRITE = new RegExp(`\\.(${GAME_BLOCK_MODELS.join('|')})\\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\\(`);

const MARK = /stampGameRevision(AfterWrite)?\(|gameRevisionPipelineSet\(|gameRevisionColumn\(/;

type Engraving =
  | { readonly kind: 'grave' }
  | { readonly kind: 'raison'; readonly why: string }
  | { readonly kind: 'dette'; readonly issue: string; readonly what: string };

const WRITERS: Readonly<Record<string, Engraving>> = {
  'services/engagement/EngagementService.ts': { kind: 'grave' },
  'services/engagement/EngagementStreaks.ts': { kind: 'grave' },
  'services/game/GloryService.ts': { kind: 'grave' },
  'services/game/MeeshSpend.ts': { kind: 'grave' },
  'services/game/MissionService.ts': { kind: 'grave' },
  'services/meesh/MeeshService.ts': { kind: 'grave' },
  'services/game/PersonalMissionService.ts': { kind: 'grave' },
  'services/game/MythicSeatService.ts': { kind: 'grave' },

  'services/accountScopedErasure.ts': {
    kind: 'raison',
    why: "efface les paliers d'un compte SUPPRIMÉ : aucune lecture de son bloc ne suit",
  },
  'services/engagement/engagementPointsBackfill.ts': {
    kind: 'raison',
    why: "outil de rattrapage lancé à la main, hors de toute requête servie : la première écriture de jeu du compte qui suit grave une révision au-dessus de tout ce qu'il a servi avant",
  },
  'services/engagement/engagementScoreBackfill.ts': {
    kind: 'raison',
    why: "outil de rattrapage lancé à la main, hors de toute requête servie : la première écriture de jeu du compte qui suit grave une révision au-dessus de tout ce qu'il a servi avant",
  },
  'services/engagement/outageStreakCatchUp.ts': {
    kind: 'raison',
    why: "rattrapage de la coupure de novembre (#21187), lancé à la main après une sauvegarde vérifiée, hors de toute requête servie",
  },

  'services/achievements/AchievementAnnounce.ts': { kind: 'dette', issue: '#10918', what: 'palier de succès annoncé' },
  'services/engagement/ActStreakRecorder.ts': { kind: 'dette', issue: '#10918', what: "séries d'acte" },
  'services/engagement/engagementAxisHistory.ts': { kind: 'dette', issue: '#10918', what: "historique d'un axe" },
  'services/game/AtlasService.ts': { kind: 'dette', issue: '#10918', what: "tampons de l'Atlas" },
  'services/game/DuoService.ts': { kind: 'dette', issue: '#10918', what: 'duos, pour les DEUX comptes' },
  'services/game/GamePhotoMomentService.ts': { kind: 'dette', issue: '#10918', what: 'moments photo et réglages photo' },
  'services/game/GamePhotoService.ts': { kind: 'dette', issue: '#10918', what: 'moments photo et réglages photo' },
  'services/game/GameProfileService.ts': { kind: 'dette', issue: '#10918', what: 'profil de jeu' },
  'services/game/GamePurge.ts': {
    kind: 'dette',
    issue: '#10918',
    what: "le compte supprimé n'est plus lu, mais son duo ouvert paie le PARTENAIRE et son groupe de ligue change pour les AUTRES membres",
  },
  'services/game/GameWeekPoints.ts': { kind: 'dette', issue: '#10918', what: 'Gloire de la semaine' },
  'services/game/GroupChallengeService.ts': { kind: 'dette', issue: '#10918', what: 'défi de groupe, pour chaque contributeur' },
  'services/game/LeaguePseudonymService.ts': { kind: 'dette', issue: '#10918', what: 'pseudonyme de ligue' },
  'services/game/LeagueService.ts': { kind: 'dette', issue: '#10918', what: 'appartenance à une ligue' },
  'services/game/LeagueSettlement.ts': { kind: 'dette', issue: '#10918', what: 'clôture de semaine, pour chaque membre' },
  'services/game/SeasonService.ts': { kind: 'dette', issue: '#10918', what: 'saisons' },
  'services/game/SeasonSettlement.ts': { kind: 'dette', issue: '#10918', what: 'date de règlement d’une saison, sortie de SeasonService' },
  'services/game/TrophyService.ts': { kind: 'dette', issue: '#10918', what: 'trophées' },
};

function productionFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : productionFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts') ? [path] : [];
  });
}

const source = (path: string): string => readFileSync(join(SRC_ROOT, path), 'utf8');

const writers = productionFiles(SRC_ROOT)
  .filter((path) => WRITE.test(readFileSync(path, 'utf8')))
  .map((path) => relative(SRC_ROOT, path).split('\\').join('/'))
  .sort();

describe("chaque écrivain de l'état du jeu dit s'il grave la révision", () => {
  it('le balayage voit bien les écrivains connus (un balayage vide resterait vert)', () => {
    expect(writers).toContain('services/game/MissionService.ts');
    expect(writers).toContain('services/game/DuoService.ts');
    expect(writers.length).toBeGreaterThan(20);
  });

  it("l'inventaire est exact : un écrivain nouveau doit répondre « et celui-là, il grave ? »", () => {
    expect(writers).toEqual(Object.keys(WRITERS).sort());
  });

  it('chaque écrivain déclaré graveur porte bien sa gravure', () => {
    const unstamped = Object.entries(WRITERS).flatMap(([path, engraving]) =>
      engraving.kind === 'grave' && !MARK.test(source(path)) ? [path] : [],
    );
    expect(unstamped).toEqual([]);
  });

  it('une dette ou une raison qui se met à graver change de colonne : l\'inventaire ne ment pas sur l\'état', () => {
    const misfiled = Object.entries(WRITERS).flatMap(([path, engraving]) =>
      engraving.kind !== 'grave' && MARK.test(source(path)) ? [path] : [],
    );
    expect(misfiled).toEqual([]);
  });

  it('une dette est nommée par son issue, une raison est écrite : jamais un oubli', () => {
    const unnamed = Object.entries(WRITERS).flatMap(([path, engraving]) => {
      if (engraving.kind === 'dette') return /^#\d+$/.test(engraving.issue) && engraving.what.length > 0 ? [] : [path];
      if (engraving.kind === 'raison') return engraving.why.length >= 40 ? [] : [path];
      return [];
    });
    expect(unnamed).toEqual([]);
  });
});
