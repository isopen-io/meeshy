import { beforeAll, describe, expect, test } from 'bun:test';

import type { GameBlockFacts } from '@meeshy/shared/utils/game/game-block';

import { ALL_LEVEL_STEPS, gameBlockFixture, gameBlockWithExtrasFixture, gameExtrasFactsFixture, gameFactsFixture } from '@/lib/api/game-fixture';
import { loadGameCatalog } from '@/lib/i18n-game-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';

import { bannerShortCount, isLargeText, offeringRewardLabel, playerBannerLabel, playerBannerModel, playerBannerPieceLabels, type PlayerBannerModel } from './player-banner';

/**
 * LA BANNIÈRE DU JOUEUR (#9494) — SEULEMENT CE QUI EXISTE. Le modèle ne pose
 * un élément que quand sa donnée existe : jamais un zéro, un tiret ou une case
 * vide. Un nouveau joueur n'a que son anneau et sa jauge.
 */
beforeAll(async () => {
  await Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map((language) => loadGameCatalog(language)));
});

/** Un joueur qui n'a que ses premiers points : niveau 3 (le niveau 1 tient jusqu'à 399 points, #9706). */
const NEWCOMER: Partial<GameBlockFacts> = {
  score: 1000,
  levelRecord: null,
  glory: 0,
  balance: 0,
  mintedLifetime: 0,
  streak: 0,
  freezes: 0,
  lastActiveDay: null,
  debitablePoints: 1000,
};

/** Le nouveau joueur sans aucun acte servi (serveur antérieur à #17370) : le premier Rêve a ses propres témoins. */
const NEWCOMER_NO_DREAM: Partial<GameBlockFacts> = { ...NEWCOMER, missions: [] };

/** Tout à zéro : niveau 1, aucun point, aucune Meesh, aucune Gloire, aucune Flamme. */
const ZERO: Partial<GameBlockFacts> = { ...NEWCOMER_NO_DREAM, score: 0, debitablePoints: 0 };

/** Le premier Rêve d'un compte neuf : un acte à faire. */
const FIRST_DREAM = { ...gameFactsFixture().missions[0]!, progress: 0, completedAt: null };

const shown = (facts: Partial<GameBlockFacts>) => {
  const model = playerBannerModel(gameBlockFixture(facts));
  if (model === null) throw new Error('un bandeau était attendu');
  return model;
};

describe('seulement ce qui a du sens (#9536)', () => {
  test('toutes les données du jeu à zéro : AUCUN bandeau', () => {
    expect(playerBannerModel(gameBlockFixture(ZERO))).toBeNull();
  });

  test('un compte neuf, son premier Rêve et une saison ouverte : AUCUN bandeau — tout compte les a, ils n’en font jamais naître un (#26821)', () => {
    expect(playerBannerModel(gameBlockFixture({ ...ZERO, missions: [FIRST_DREAM] }))).toBeNull();
    const game = gameBlockWithExtrasFixture({ ...ZERO, missions: [FIRST_DREAM] }, { trophies: [], league: { ...gameBlockWithExtrasLeague(), consented: false }, season: { stars: 0, claimedSteps: [], sealOwned: false } });
    expect(game.season).not.toBeNull();
    expect(playerBannerModel(game)).toBeNull();
  });

  test('au premier point gagné, le bandeau paraît, et le Rêve avec lui (#26821)', () => {
    const model = shown({ ...ZERO, score: 12, debitablePoints: 12, missions: [FIRST_DREAM] });
    expect({ points: model.points, missions: model.missions }).toEqual({ points: 12, missions: { done: 0, total: 1 } });
  });

  test('pas de points : pas de total de points, même avec une Meesh gardée', () => {
    const model = shown({ ...ZERO, balance: 1 });
    expect(model.points).toBeNull();
    expect(model.meeshes).toBe(1);
  });

  test('des points : le total paraît', () => {
    expect(shown({ ...ZERO, score: 12, debitablePoints: 12 }).points).toBe(12);
  });

  test('niveau 1 : aucun détail de niveau (ni anneau, ni jauge), mais les points restent dits', () => {
    const model = shown({ ...ZERO, score: 12, debitablePoints: 12 });
    expect(model.level).toBeNull();
    expect(model.points).toBe(12);
  });

  test('au-delà du niveau 1 : l’anneau et la jauge vers le niveau suivant', () => {
    const { level } = shown(NEWCOMER);
    expect(level?.level).toBeGreaterThan(1);
    expect(level?.nextLevel).toBe((level?.level ?? 0) + 1);
    expect(level?.pointsToNext).toBeGreaterThan(0);
  });

  test('un nouveau joueur : l’anneau, la jauge et ses points — rien d’autre', () => {
    const model = shown(NEWCOMER);
    expect({ meeshes: model.meeshes, rank: model.rank, league: model.league, flame: model.flame }).toEqual({ meeshes: null, rank: null, league: null, flame: null });
  });

  test('pas de Meeshes : pas de Meeshes ; elles paraissent dès la première gardée', () => {
    expect(shown(NEWCOMER).meeshes).toBeNull();
    expect(shown({ ...NEWCOMER, balance: 1 }).meeshes).toBe(1);
  });

  test('le contenant de l’Héritage paraît avec la première Meesh gardée, nommé par son palier (#17437)', () => {
    expect(shown(NEWCOMER).treasury).toBeNull();
    expect(shown({ ...NEWCOMER, balance: 1 }).treasury).toBe('bourse');
    expect(shown({ ...NEWCOMER, balance: 120 }).treasury).toBe('coffre');
    expect(playerBannerPieceLabels(shown({ ...NEWCOMER, balance: 120 }), 'fr').treasury).toBe('Héritage : Coffre');
  });

  test('pas de Gloire : pas de blason ; il paraît dès la première Gloire', () => {
    expect(shown(NEWCOMER).rank).toBeNull();
    const model = shown({ ...NEWCOMER, glory: 1 });
    expect(model.rank).not.toBeNull();
    expect({ ...model, rank: null }).toEqual({ ...shown(NEWCOMER), rank: null });
  });

  test('pas de Flamme : pas de Flamme ; elle paraît quand elle brûle, et seulement alors', () => {
    expect(shown(NEWCOMER).flame).toBeNull();
    const lit = shown({ ...NEWCOMER, streak: 23, lastActiveDay: '2026-10-05' });
    expect(lit.flame?.days).toBe(23);
    const out = shown({ ...NEWCOMER, streak: 0, broken: { streak: 6, lastActiveDay: '2026-10-03' } });
    expect(out.flame).toBeNull();
  });

  test('pas de ligue : pas de ligue ; avec le consentement et un groupe, sa gemme et la place', () => {
    expect(shown(NEWCOMER).league).toBeNull();
    const model = playerBannerModel(gameBlockWithExtrasFixture());
    expect(model?.league?.league).toBe('jade');
    expect(model?.league?.place).toBeGreaterThanOrEqual(1);
  });

  test('sans consentement, aucune ligue — même avec un groupe', () => {
    const model = playerBannerModel(gameBlockWithExtrasFixture({}, { league: { ...gameBlockWithExtrasLeague(), consented: false } }));
    expect(model?.league).toBeNull();
  });

  test('une seule donnée suffit à porter le bandeau : la Flamme seule', () => {
    const model = shown({ ...ZERO, streak: 3, lastActiveDay: '2026-10-05' });
    expect(model.flame?.days).toBe(3);
    expect({ level: model.level, points: model.points, meeshes: model.meeshes, rank: model.rank }).toEqual({ level: null, points: null, meeshes: null, rank: null });
  });

  test('au plafond du rang, plus de niveau suivant ni de points manquants, et le rang qui l’ouvre (#9688)', () => {
    const top = shown({ ...NEWCOMER, ...ALL_LEVEL_STEPS, score: 50_000_000, debitablePoints: 50_000_000, levelRecord: 499 });
    expect(top.level?.level).toBe(499);
    expect({ nextLevel: top.level?.nextLevel, pointsToNext: top.level?.pointsToNext, opener: top.level?.opener }).toEqual({ nextLevel: null, pointsToNext: null, opener: 'ambassadeur' });
    expect(playerBannerLabel(top, 'fr')).toContain('Ambassadeur ouvre la suite');
  });
});

describe('ce que lit le lecteur d’écran — une phrase complète', () => {
  test('fr : le nouveau joueur, son niveau, son palier et sa marche vers le suivant', () => {
    const model = shown(NEWCOMER_NO_DREAM);
    expect(playerBannerLabel(model, 'fr')).toMatch(/^Ta lumière au niveau \d+, Étincelle, \d+ % vers le \d+$/);
  });

  test('fr : au niveau 1, le total de points est dit — il n’y a pas de niveau à lire', () => {
    const model = shown({ ...ZERO, score: 12, debitablePoints: 12 });
    expect(playerBannerLabel(model, 'fr')).toMatch(/^12 étincelles$/);
  });

  test('fr : tout ce qui existe, dans l’ordre de la rangée compacte — le rang en tête, puis l’anneau et le milieu (#19705, #17394)', () => {
    const model = shownExtras({ balance: 12, streak: 23, glory: 620 });
    expect(playerBannerLabel(model, 'fr')).toMatch(/^Murmure IV, gloire 620, [\d\s\u202f]+ de gloire jusqu’à Murmure III, Ta lumière au niveau \d+, \p{L}+, \d+ % vers le \d+, Flamme 23 jours, 12 Meeshes, Rêve : \d+ sur \d+, Héritage : Escarcelle, joute de Jade · \d+(re|e)$/u);
  });

  test('fr : trophées et saison ne sont dits que dans la disposition grand texte, où ils restent (#11125)', () => {
    const model = shownExtras({ balance: 12, streak: 23, glory: 620 });
    expect(playerBannerLabel(model, 'fr')).not.toMatch(/Trophées|Voyage/);
    expect(playerBannerLabel(model, 'fr', 'large')).toMatch(/Trophées : \d+, Voyage : \d+ pas$/);
  });

  test('le rang : la division V..I et la place du Mythe, dites et dessinées (#9636)', () => {
    const model = shownExtras({ glory: 620 });
    expect(model.rank).toMatchObject({ rank: 'murmure', division: 4, mythic: null });
    expect(playerBannerLabel(model, 'fr')).toContain('Murmure IV');
    const mythe = shownExtras({ glory: 1_000_000, mythic: true, mythicSeat: { number: 18, edition: 22 } });
    expect(mythe.rank).toMatchObject({ rank: 'mythe', division: null, mythic: { number: 18, edition: 22 } });
    expect(playerBannerLabel(mythe, 'fr')).toContain('Mythe n° 18');
  });

  test('en : l’ordinal anglais de la place', () => {
    const model = shownExtras({ balance: 12, streak: 23 });
    expect(playerBannerLabel(model, 'en')).toMatch(/^\p{L}+ [IV]+, glory \d+, .*, Your light at level \d+, .*, Flame 23 days, .*, Dream: \d+ of \d+, Legacy: Pouch, Jade joust · \d+(st|nd|rd|th)$/u);
  });

  test('aucune langue ne laisse une clé nue, un paramètre en clair ou un « undefined »', () => {
    const model = shownExtras({ balance: 12, streak: 23 });
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      const label = [playerBannerLabel(model, language, 'large'), playerBannerPieceLabels(model, language).rank ?? ''].join(' ');
      expect({ language, defect: /game\.|\{\w+\}|undefined|NaN/.test(label) }).toEqual({ language, defect: false });
    }
  });
});

function shownExtras(facts: Partial<GameBlockFacts>) {
  const model = playerBannerModel(gameBlockWithExtrasFixture(facts));
  if (model === null) throw new Error('un bandeau était attendu');
  return model;
}

function gameBlockWithExtrasLeague() {
  return gameExtrasFactsFixture().league;
}

/**
 * AUX TRÈS GRANDES TAILLES DE TEXTE (#9494) — « au-delà de la taille XXL, la
 * jauge passe sous l'anneau ». Sur iOS, XXL grossit le texte de 21/17 et
 * xxxLarge de 23/17 ; le web lit la taille de la racine : 16 px est le texte
 * ordinaire, et le seuil tombe entre XXL et xxxLarge.
 */
describe('isLargeText', () => {
  test('le texte ordinaire et jusqu’à XXL : la jauge reste à côté de l’anneau', () => {
    expect(isLargeText(16)).toBe(false);
    expect(isLargeText(16 * (21 / 17))).toBe(false);
  });

  test('au-delà de XXL : la jauge passe sous l’anneau', () => {
    expect(isLargeText(16 * (23 / 17))).toBe(true);
    expect(isLargeText(32)).toBe(true);
  });

  test('une taille illisible ne casse rien : disposition ordinaire', () => {
    expect(isLargeText(Number.NaN)).toBe(false);
    expect(isLargeText(0)).toBe(false);
  });
});

/**
 * LES PIÈCES DU BANDEAU (porteur 2026-10-16) : s'ajoutent les trophées, la mission du jour et la saison — SEULEMENT quand
 * ils existent. Et les points du bandeau sont la POCHE d'étincelles, pas la base du niveau.
 */
describe('les étincelles du bandeau sont la poche', () => {
  test('avec les étincelles servies, le total montré est la poche — et le niveau se lit sur elle (#10892)', () => {
    const model = shown({ ...ZERO, score: 0, debitablePoints: 0, glory: 2000, sparks: { pocket: 900, cycle: 10_000, lifetime: 12_000, debt: 0 } });
    expect(model.points).toBe(900);
    expect(model.level?.level).toBe(3);
  });

  test('sans les étincelles (ancien serveur), l\'ancien score fait foi', () => {
    expect(shown({ ...ZERO, score: 12, debitablePoints: 12 }).points).toBe(12);
  });
});

describe('trophées, mission du jour et saison', () => {
  test('rien à zéro : aucune de ces trois pièces', () => {
    const model = shown(NEWCOMER_NO_DREAM);
    expect(model.trophies).toBeNull();
    expect(model.missions).toBeNull();
    expect(model.season).toBeNull();
  });

  test('des trophées : leur nombre', () => {
    const game = gameBlockWithExtrasFixture(NEWCOMER, { trophies: [{ key: 'trophy.prestige.1', awardedAt: '2026-11-01T00:00:00.000Z' }] });
    expect(playerBannerModel(game)?.trophies).toBe(game.trophies?.items.length);
    expect((playerBannerModel(game)?.trophies ?? 0) > 0).toBe(true);
  });

  test('des missions du jour ouvertes : combien sont faites sur combien', () => {
    const game = gameBlockWithExtrasFixture({ ...NEWCOMER, levelRecord: 9 });
    const model = playerBannerModel(game);
    expect(game.missions.unlocked).toBe(true);
    expect(model?.missions).toEqual({ done: game.missions.items.filter((m) => m.completedAt !== null).length, total: game.missions.items.length });
  });

  test('missions verrouillées sans acte servi (serveur antérieur) : pas de pièce', () => {
    const game = gameBlockFixture({ ...ZERO, score: 12, debitablePoints: 12 });
    expect(game.missions.unlocked).toBe(false);
    expect(playerBannerModel(game)?.missions ?? null).toBeNull();
  });

  test('le premier Rêve, sous le niveau 5 : sa pièce dit son acte unique (#17370)', () => {
    const game = gameBlockFixture({ ...ZERO, score: 12, debitablePoints: 12, missions: [FIRST_DREAM] });
    expect(game.missions.unlocked).toBe(false);
    expect(playerBannerModel(game)?.missions).toEqual({ done: 0, total: 1 });
  });

  test('une saison ouverte : les étoiles gagnées', () => {
    const game = gameBlockWithExtrasFixture(NEWCOMER, { season: { stars: 25, claimedSteps: [1], sealOwned: false } });
    expect(game.season).not.toBeNull();
    expect(playerBannerModel(game)?.season).toEqual({ stars: game.season?.stars ?? 0 });
  });

  test('l\'étiquette lue dit chacune de ces pièces', () => {
    const game = gameBlockWithExtrasFixture({ ...NEWCOMER, levelRecord: 9 }, { trophies: [{ key: 'trophy.prestige.1', awardedAt: '2026-11-01T00:00:00.000Z' }], season: { stars: 25, claimedSteps: [], sealOwned: false } });
    const model = playerBannerModel(game);
    expect(model).not.toBeNull();
    const label = playerBannerLabel(model!, 'fr', 'large');
    expect(label).toContain('Trophées');
    expect(label).toContain('Voyage');
  });
});

describe('un nom accessible par pièce', () => {
  test('chaque pièce présente a son nom ; une pièce absente n\'en a pas', () => {
    const game = gameBlockWithExtrasFixture({ ...NEWCOMER, glory: 2000, levelRecord: 9, balance: 12, streak: 23 }, { trophies: [{ key: 'trophy.prestige.1', awardedAt: '2026-11-01T00:00:00.000Z' }] });
    const labels = playerBannerPieceLabels(playerBannerModel(game)!, 'fr');
    expect(Object.entries(labels).filter(([piece, label]) => ['level', 'sparks', 'meesh', 'rank', 'trophies', 'missions'].includes(piece) && (label ?? '').length === 0).map(([piece]) => piece)).toEqual([]);
    const bare = playerBannerPieceLabels(playerBannerModel(gameBlockFixture(NEWCOMER))!, 'fr');
    expect(bare.meesh).toBeNull();
    expect(bare.rank).toBeNull();
    expect(bare.trophies).toBeNull();
  });

  test('les noms disent la pièce : ta lumière, son niveau et son palier (#17394, #19892), les étincelles et la marche vers le suivant', () => {
    const labels = playerBannerPieceLabels(playerBannerModel(gameBlockFixture(NEWCOMER))!, 'fr');
    expect(labels.level).toMatch(/^Ta lumière au niveau \d+, /);
    expect(labels.sparks).toContain('Étincelles');
    expect(labels.sparks).toMatch(/vers le/);
  });
});

/**
 * LE RANG ET SA GLOIRE (#11125, porteur 2026-10-20) — le rang se lit comme le niveau : sa jauge de Gloire (la marche dans la
 * division) et ce qui manque pour le rang suivant. Tout est LU dans le bloc `glory` servi, rien n'est recalculé.
 */
describe('le rang porte sa Gloire, sa jauge et ce qui manque', () => {
  test('lus tels quels dans le bloc servi : la Gloire, la marche, le manque et le rang suivant', () => {
    const game = gameBlockWithExtrasFixture({ glory: 620 });
    const { glory } = game;
    expect(glory.next).not.toBeNull();
    expect(playerBannerModel(game)?.rank).toEqual({
      rank: 'murmure',
      division: 4,
      mythic: null,
      glory: 620,
      progress: glory.progress,
      gloryMissing: glory.gloryMissing,
      next: { rank: glory.next!.rank, division: glory.next!.division5 ?? glory.next!.division },
    });
  });

  test('rien n’est recalculé : un manque servi différent du seuil est montré tel quel', () => {
    const game = gameBlockWithExtrasFixture({ glory: 620 });
    const served = { ...game, glory: { ...game.glory, gloryMissing: 7, progress: 0.25 } };
    expect(playerBannerModel(served)?.rank).toMatchObject({ gloryMissing: 7, progress: 0.25 });
  });

  test('le Mythe n’a pas de suite : ni rang suivant ni manque', () => {
    const mythe = shownExtras({ glory: 1_000_000, mythic: true, mythicSeat: { number: 18, edition: 22 } });
    expect(mythe.rank).toMatchObject({ glory: 1_000_000, next: null, gloryMissing: null });
  });

  test('le nom accessible du rang : son nom, sa Gloire et ce qui manque vers le suivant', () => {
    const game = gameBlockWithExtrasFixture({ glory: 620 });
    const labels = playerBannerPieceLabels(playerBannerModel(game)!, 'fr');
    expect(labels.rank).toMatch(/^Murmure IV, gloire 620, [\d\s\u202f]+ de gloire jusqu’à Murmure III$/u);
  });

  test('au Mythe : le nom et la Gloire seule, sans « encore »', () => {
    const mythe = shownExtras({ glory: 1_000_000, mythic: true, mythicSeat: { number: 18, edition: 22 } });
    const label = playerBannerPieceLabels(mythe, 'fr').rank ?? '';
    expect(label).toMatch(/^Mythe n° 18, gloire 1[\s\u202f]000[\s\u202f]000$/u);
    expect(label).not.toContain('encore');
  });
});

/**
 * LE CHIFFRE COURT DU BANDEAU (porteur 2026-10-20, #11125) — « 5 543 vers Passeur II », « 12,3 k vers le 62 » : le chiffre
 * plein sous 10 000, compact dès 10 000 (une décimale au plus), dans la langue de l'interface.
 */
describe('bannerShortCount', () => {
  test('sous 10 000 : le chiffre plein de la langue', () => {
    expect(bannerShortCount(5543, 'fr')).toBe(new Intl.NumberFormat('fr-FR').format(5543));
    expect(bannerShortCount(9999, 'en')).toBe('9,999');
  });

  test('dès 10 000 : compact, une décimale au plus', () => {
    expect(bannerShortCount(10_000, 'en')).toBe('10K');
    expect(bannerShortCount(12_345, 'en')).toBe('12.3K');
    expect(bannerShortCount(12_345, 'fr')).toBe(new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 }).format(12_345));
    expect(bannerShortCount(1_000_000, 'fr')).toBe(new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 }).format(1_000_000));
  });

  test('l’arabe garde les chiffres latins du jeu', () => {
    expect(bannerShortCount(12_345, 'ar')).toMatch(/12[.,٫]3/);
  });
});

describe('le bandeau porte l’Offrande prête et la Flamme à risque (#17796)', () => {
  test('le signal est lu du bloc servi, sans rien recalculer', () => {
    const base = gameBlockFixture();
    const served = { ...base, missions: { ...base.missions, unlocked: true }, chest: { ...base.chest, status: 'ready' as const }, flame: { ...base.flame, status: 'at-risk' as const, days: 4 } };
    expect(playerBannerModel(served)?.attention).toEqual({ chestReady: true, flameAtRisk: true });
  });

  test('une Offrande voilée et une Flamme allumée ne signalent rien', () => {
    const base = gameBlockFixture();
    const quiet = { ...base, chest: { ...base.chest, status: 'locked' as const }, flame: { ...base.flame, status: 'lit' as const } };
    expect(playerBannerModel(quiet)?.attention).toEqual({ chestReady: false, flameAtRisk: false });
  });
});

describe('l’Offrande prête se dit sur le bandeau (#18199)', () => {
  const READY: PlayerBannerModel = { ...shown(NEWCOMER), missions: { done: 3, total: 3 }, attention: { chestReady: true, flameAtRisk: false } };

  test('la phrase lue la dit après le Rêve, et la pièce porte son propre nom', () => {
    expect(playerBannerLabel(READY, 'fr')).toContain('Rêve : 3 sur 3, Offrande prête');
    expect(playerBannerPieceLabels(READY, 'fr').offering).toBe('Offrande prête : l’ouvrir');
  });

  test('sans Offrande prête : ni phrase, ni pièce', () => {
    const quiet: PlayerBannerModel = { ...READY, attention: { chestReady: false, flameAtRisk: false } };
    expect(playerBannerLabel(quiet, 'fr')).not.toContain('Offrande');
    expect(playerBannerPieceLabels(quiet, 'fr').offering).toBeNull();
  });

  test('le gain d’une Offrande ouverte se dit en étincelles, au singulier comme au pluriel', () => {
    expect(offeringRewardLabel(1, 'fr')).toBe('Offrande ouverte :\u00a0+1 étincelle');
    expect(offeringRewardLabel(40, 'fr')).toBe('Offrande ouverte :\u00a0+40 étincelles');
  });

  test('les sept langues disent l’Offrande, prête et ouverte', () => {
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      expect(playerBannerPieceLabels(READY, language).offering).not.toMatch(/game\.banner/);
      expect(offeringRewardLabel(40, language)).not.toMatch(/game\.banner/);
      expect(offeringRewardLabel(40, language)).toContain('40');
    }
  });
});
