import XCTest
@testable import Meeshy
import MeeshyUI

/// Les chorégraphies sont des FONCTIONS du temps (#9381) : « à 0,45 s, le marteau est
/// en bas » se prouve sans écran, et le haptique tombe sur les mêmes instants.
final class GameTimelineTests: XCTestCase {

    func test_durations_areThoseOfTheBoard() {
        XCTAssertEqual(GameTimeline.strikeDuration, 1.2)
        XCTAssertEqual(GameTimeline.rankDuration, 1.6)
        XCTAssertEqual(GameTimeline.levelGainDuration, 0.6)
        XCTAssertEqual(GameTimeline.levelLossDuration, 0.8)
        XCTAssertEqual(GameTimeline.badgeDuration, 0.7)
        XCTAssertEqual(GameTimeline.chestDuration, 1.4)
    }

    func test_strike_theHammerIsDownAtTheImpact_andRisesAfterward() {
        let atImpact = GameTimeline.strike(at: GameTimeline.strikeImpact)
        XCTAssertEqual(atImpact.hammer, 1, accuracy: 0.001)
        XCTAssertLessThan(GameTimeline.strike(at: 0.7).hammer, 0.01)
        XCTAssertEqual(GameTimeline.strike(at: 0).hammer, 0)
    }

    func test_strike_theCoinFlipsOnlyAfterTheImpact_andShowsItsNumberAtTheEnd() {
        XCTAssertEqual(GameTimeline.strike(at: GameTimeline.strikeImpact).flip, 0)
        XCTAssertEqual(GameTimeline.strike(at: GameTimeline.strikeDuration).flip, 1, accuracy: 0.001)
        XCTAssertGreaterThan(GameTimeline.strike(at: 0.9).flip, GameTimeline.strike(at: 0.7).flip)
    }

    func test_strike_theWaveStartsAtTheImpactAndIsDoneBeforeTheEnd() {
        XCTAssertEqual(GameTimeline.strike(at: 0.3).wave, 0)
        XCTAssertEqual(GameTimeline.strike(at: 0.95).wave, 1, accuracy: 0.001)
    }

    func test_strike_theHapticShockLandsOnTheImpact() {
        XCTAssertEqual(GameHapticPattern.strike.first?.time, GameTimeline.strikeImpact)
        XCTAssertEqual(GameHapticPattern.strike.first?.intensity, 1.0, "un choc net")
        XCTAssertLessThan(GameHapticPattern.strike[1].intensity, 0.6, "puis un léger rebond")
    }

    func test_rank_threeTapsOnePerStroke_atTheInstantEachStrokeLights() {
        XCTAssertEqual(GameHapticPattern.rank.count, 3)
        XCTAssertEqual(GameHapticPattern.rank.map(\.time), GameTimeline.rankStrokeTimes)
        let lit = GameTimeline.rank(at: GameTimeline.rankStrokeTimes[1] + 0.15)
        XCTAssertEqual(lit.strokes[1], 1, accuracy: 0.001)
        XCTAssertEqual(lit.strokes[0], 0, accuracy: 0.001)
    }

    func test_rank_theShieldRisesFirst_theTenantsLandLast() {
        XCTAssertEqual(GameTimeline.rank(at: 0.5).rise, 1, accuracy: 0.001)
        XCTAssertEqual(GameTimeline.rank(at: 1.0).tenants, 0)
        XCTAssertEqual(GameTimeline.rank(at: GameTimeline.rankDuration).tenants, 1, accuracy: 0.001)
    }

    func test_level_theRingFillsIn06AndEmptiesIn08() {
        XCTAssertEqual(GameTimeline.ringProgress(from: 0.2, to: 0.9, at: GameTimeline.levelGainDuration, duration: GameTimeline.levelGainDuration), 0.9, accuracy: 0.001)
        XCTAssertEqual(GameTimeline.ringProgress(from: 0.9, to: 0.1, at: GameTimeline.levelLossDuration, duration: GameTimeline.levelLossDuration), 0.1, accuracy: 0.001)
        XCTAssertEqual(GameTimeline.ringProgress(from: 0.2, to: 0.9, at: 0, duration: 0.6), 0.2, accuracy: 0.001)
    }

    func test_level_aLossPlaysNoHaptic_aGainPlaysOneLightTap() {
        XCTAssertEqual(GameHapticPattern.levelGain.count, 1)
        XCTAssertLessThan(GameHapticPattern.levelGain[0].intensity, 0.5)
    }

    func test_badge_theMaterialRisesFromTheBottomWhenLit_andRetreatsWhenExtinguished() {
        XCTAssertEqual(GameTimeline.badgeFill(lighting: true, at: 0), 0)
        XCTAssertEqual(GameTimeline.badgeFill(lighting: true, at: GameTimeline.badgeDuration), 1, accuracy: 0.001)
        XCTAssertEqual(GameTimeline.badgeFill(lighting: false, at: 0), 1)
        XCTAssertEqual(GameTimeline.badgeFill(lighting: false, at: GameTimeline.badgeDuration), 0, accuracy: 0.001)
    }

    func test_chest_theLidOpensFirst_thenTheRewardsRiseOneByOne_withOneTapEach() {
        XCTAssertEqual(GameTimeline.chestLid(at: GameTimeline.chestLidEnd), 1, accuracy: 0.001)
        XCTAssertEqual(GameTimeline.reward(0, at: 0.4), 0)
        XCTAssertEqual(GameTimeline.reward(2, at: GameTimeline.rewardStart(2)), 0)
        XCTAssertEqual(GameTimeline.reward(2, at: GameTimeline.chestDuration), 1, accuracy: 0.001)
        XCTAssertEqual(GameHapticPattern.chest(rewards: 3).map(\.time), (0..<3).map(GameTimeline.rewardStart))
        XCTAssertTrue(GameHapticPattern.chest(rewards: 0).isEmpty)
    }

    func test_chest_everyRewardIsOutBeforeTheChoreographyEnds() {
        XCTAssertLessThanOrEqual(GameTimeline.rewardStart(2) + 0.3, GameTimeline.chestDuration + 1e-9)
    }

    func test_reducedDuration_isTheKitShortFade() {
        XCTAssertEqual(GameTimeline.reducedDuration, Double(MeeshyMotionRecipe.reducedFadeMilliseconds) / 1000, accuracy: 1e-9)
    }

    func test_levelRingScale_whenAGainIsCelebrated_growsTheRing_andNeverUnderReducedMotion() {
        XCTAssertGreaterThan(GameTimeline.levelRingScale(celebrating: true, reduceMotion: false), 1)
        XCTAssertEqual(GameTimeline.levelRingScale(celebrating: false, reduceMotion: false), 1)
        XCTAssertEqual(GameTimeline.levelRingScale(celebrating: true, reduceMotion: true), 1, "réduit : aucun rebond")
        XCTAssertLessThanOrEqual(GameTimeline.levelRingCelebrationHoldMilliseconds, MeeshyMotionRecipe.nonLoopCeilingMilliseconds)
    }

    func test_rewardRise_overshootsItsPlace_thenSettles_onTheChestClock() {
        let start = GameTimeline.rewardStart(1)
        XCTAssertEqual(GameTimeline.rewardRise(1, at: start), 0, accuracy: 1e-9)
        XCTAssertEqual(GameTimeline.rewardRise(1, at: start + 0.3), 1, accuracy: 1e-9)
        let peak = stride(from: start, through: start + 0.3, by: 0.01).map { GameTimeline.rewardRise(1, at: $0) }.max() ?? 0
        XCTAssertGreaterThan(peak, 1, "une récompense se célèbre : elle dépasse sa place avant de s'y poser")
        XCTAssertLessThan(peak, 1.2, "le dépassement reste discret")
        XCTAssertEqual(GameTimeline.rewardRise(4, at: GameTimeline.rewardStart(4) + 0.3), 1, accuracy: 1e-9,
                       "un coffre de cinq lignes pose aussi la dernière")
    }

    func test_chestDuration_keepsTheBoardForThreeRewards_andLetsAFifthOneOut() {
        XCTAssertEqual(GameTimeline.chestDuration(rewards: 3), GameTimeline.chestDuration)
        XCTAssertEqual(GameTimeline.chestDuration(rewards: 0), GameTimeline.chestDuration)
        let four = GameTimeline.chestDuration(rewards: 4)
        XCTAssertGreaterThan(four, GameTimeline.chestDuration)
        XCTAssertEqual(GameTimeline.reward(3, at: four), 1, accuracy: 1e-9, "la quatrième ligne sort avant que l'horloge s'arrête")
        let five = GameTimeline.chestDuration(rewards: 5)
        XCTAssertEqual(GameTimeline.reward(4, at: five), 1, accuracy: 1e-9, "la cinquième ligne sort avant que l'horloge s'arrête")
    }

    func test_window_isClampedToZeroAndOne() {
        XCTAssertEqual(GameTimeline.window(-1, from: 0, to: 1), 0)
        XCTAssertEqual(GameTimeline.window(5, from: 0, to: 1), 1)
        XCTAssertEqual(GameTimeline.window(0.5, from: 0, to: 1), 0.5)
    }

    /// L'irisation est la matière du PRISME (édition millième, rang Mythe) : une pièce
    /// d'argent ou d'or n'en reçoit aucune, et seule la pièce la porte — pas Mee et Meo.
    func test_prismTilt_paintsNothingOnACoinThatIsNotPrism() {
        XCTAssertEqual(GamePrismTilt.intensity(active: false), 0)
        XCTAssertGreaterThan(GamePrismTilt.intensity(active: true), 0)
    }

    /// Le capteur ne tourne que pour une irisation qui BOUGE à l'écran : ni hors écran, ni pour une
    /// matière qui n'en a pas, ni sous « réduire les animations » (l'irisation y est figée).
    func test_prismTilt_theSensorRunsOnlyWhenActiveVisibleAndMoving() {
        XCTAssertTrue(GamePrismTilt.sensorRuns(active: true, visible: true, reduceMotion: false))
        XCTAssertFalse(GamePrismTilt.sensorRuns(active: true, visible: false, reduceMotion: false))
        XCTAssertFalse(GamePrismTilt.sensorRuns(active: false, visible: true, reduceMotion: false))
        XCTAssertFalse(GamePrismTilt.sensorRuns(active: true, visible: true, reduceMotion: true))
    }
}

/// La tape « niveau gagné » ne joue que pour une montée CONFIRMÉE (#9381) : un niveau
/// qui remonte parce qu'une frappe refusée l'a rendu n'a rien gagné.
final class GameLevelConfirmationTests: XCTestCase {

    func test_aRefusedMint_givingTheLevelBack_isNotAGain() {
        var sut = GameLevelConfirmation(confirmed: 34)
        XCTAssertFalse(sut.observe(level: 33, settled: false), "la frappe baisse le niveau en vol")
        XCTAssertFalse(sut.observe(level: 34, settled: false), "le refus le rend, en vol")
        XCTAssertFalse(sut.observe(level: 34, settled: true), "réglé : le niveau d'avant, rien de gagné")
    }

    func test_aRealClimbWhileSettled_isAGain_once() {
        var sut = GameLevelConfirmation(confirmed: 34)
        XCTAssertTrue(sut.observe(level: 35, settled: true))
        XCTAssertFalse(sut.observe(level: 35, settled: true))
    }

    func test_aClimbReadDuringAGesture_isPlayedWhenItSettles() {
        var sut = GameLevelConfirmation(confirmed: 34)
        XCTAssertFalse(sut.observe(level: 35, settled: false), "le coffre est ouvert, pas encore réglé")
        XCTAssertTrue(sut.observe(level: 35, settled: true))
    }

    func test_aConfirmedLoss_thenClimbingBackToTheOldLevel_isAGain() {
        var sut = GameLevelConfirmation(confirmed: 34)
        XCTAssertFalse(sut.observe(level: 33, settled: true))
        XCTAssertTrue(sut.observe(level: 34, settled: true))
    }
}
