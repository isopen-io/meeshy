import Foundation
import Testing
@testable import MeeshyUI

/// #21889, décisions du porteur du 2026-12-05 : la rangée reste compacte sous
/// l'anneau, le lecteur n'a pas de cadre à lui dans une bulle, et une note
/// talkie anime son onde sur le niveau du son joué.
@Suite("AudioPlayerChromePlan.unframed")
struct AudioPlayerUnframedPlanTests {

    @Test("une tenue sans cadre garde sa mise en page, sans fond ni bord", arguments: AudioPlayerChrome.allCases)
    func test_unframed_dropsFrameOnly(chrome: AudioPlayerChrome) {
        let base = AudioPlayerChromePlan.plan(for: chrome)
        let plan = base.unframed()
        #expect(!plan.drawsFrame)
        #expect(plan.showsCardBackground == base.showsCardBackground, "les marges de la carte restent : la bulle n'en a pas d'autres")
        #expect(plan.showsRightChips == base.showsRightChips)
        #expect(plan.rendersTranscription == base.rendersTranscription)
    }

    @Test("par défaut, seule la carte dessine son cadre", arguments: AudioPlayerChrome.allCases)
    func test_default_drawsFrameIffCard(chrome: AudioPlayerChrome) {
        #expect(AudioPlayerChromePlan.plan(for: chrome).drawsFrame == (chrome == .card))
    }

    @Test("une note d'avancement sans cadre reste sans cadre")
    func test_progressOnlyThenUnframed() {
        let plan = AudioPlayerChromePlan.plan(for: .card).progressOnly().unframed()
        #expect(plan.showsOnlyProgress)
        #expect(!plan.drawsFrame)
        #expect(!AudioPlayerChromePlan.plan(for: .card).unframed().progressOnly().drawsFrame)
    }
}

@Suite("AudioProgressRingRecipe — rangée compacte")
struct AudioPercentRowReserveTests {

    @Test("le texte s'écarte du disque de sa cible puis de sa ligne")
    func test_percentDepth_coversInsetAndLine() {
        let recipe = AudioProgressRingRecipe.resolve(discDiameter: 40)
        #expect(recipe.percentDepth(lines: 1) > recipe.percentTouchReach)
        #expect(recipe.percentDepth(lines: 2) > recipe.percentDepth(lines: 1))
    }

    @Test("la rangée ne réserve que ce que ses marges ne couvrent pas")
    func test_rowReserve_isWhatClearanceLacks() {
        let recipe = AudioProgressRingRecipe.resolve(discDiameter: 40)
        #expect(recipe.rowReserve(lines: 1, clearance: 100) == 0)
        #expect(recipe.rowReserve(lines: 1, clearance: 0) == recipe.percentDepth(lines: 1))
        #expect(recipe.rowReserve(lines: 1, clearance: 5) == recipe.percentDepth(lines: 1) - 5)
    }

    @Test("une carte (12 pt de marge) ne s'allonge que de quelques points")
    func test_cardRow_reservesAFewPointsAtMost() {
        let recipe = AudioProgressRingRecipe.resolve(discDiameter: 40)
        #expect(recipe.rowReserve(lines: 1, clearance: 12) < 6)
    }

    @Test("une ligne contre l'anneau compte ses glyphes contourés : une fois et demie la police")
    func test_lineHeight_coversOutlinedGlyphs() {
        #expect(AudioProgressRingRecipe.ringLineHeight >= Double(AudioProgressRingRecipe.percentFontSize) * 1.5)
    }
}

@Suite("MeeshyVoiceLevelLaw")
struct MeeshyVoiceLevelLawTests {

    @Test("le plancher vaut le silence, 0 dBFS la pleine voix")
    func test_level_mapsDecibelsToUnit() {
        #expect(MeeshyVoiceLevelLaw.level(decibels: MeeshyVoiceLevelLaw.floorDecibels) == 0)
        #expect(MeeshyVoiceLevelLaw.level(decibels: -120) == 0)
        #expect(MeeshyVoiceLevelLaw.level(decibels: 0) == 1)
        #expect(abs(MeeshyVoiceLevelLaw.level(decibels: -25) - 0.5) < 0.0001)
        #expect(MeeshyVoiceLevelLaw.level(decibels: .nan) == 0)
    }

    @Test("montée rapide, descente lente")
    func test_smoothed_attackAndRelease() {
        #expect(abs(MeeshyVoiceLevelLaw.smoothed(previous: 0, target: 1) - MeeshyVoiceLevelLaw.attack) < 0.0001)
        #expect(abs(MeeshyVoiceLevelLaw.smoothed(previous: 1, target: 0) - (1 - MeeshyVoiceLevelLaw.release)) < 0.0001)
    }
}

@Suite("AudioLiveWaveLaw")
struct AudioLiveWaveLawTests {

    private let base: [CGFloat] = [4, 10, 20, 28, 12]

    @Test("à pleine voix, l'onde garde sa forme")
    func test_fullLevel_keepsShape() {
        #expect(AudioLiveWaveLaw.heights(base: base, level: 1) == base)
    }

    @Test("au silence, l'onde s'abaisse sans disparaître")
    func test_silence_lowersButKeepsBars() {
        let heights = AudioLiveWaveLaw.heights(base: base, level: 0)
        #expect(heights.count == base.count)
        #expect(zip(heights, base).allSatisfy { $0 <= $1 })
        #expect(heights.allSatisfy { $0 >= AudioWaveformStripLayout.barMinHeight })
        #expect(heights[3] < base[3])
    }

    @Test("le niveau fait monter l'onde")
    func test_level_isMonotonic() {
        let low = AudioLiveWaveLaw.heights(base: base, level: 0.2)
        let high = AudioLiveWaveLaw.heights(base: base, level: 0.8)
        #expect(high[3] > low[3])
    }
}

@Suite("AudioPlaybackManager — niveau de sortie")
@MainActor
struct AudioPlaybackManagerLevelTests {

    @Test("sans mesure, aucun niveau")
    func test_metering_offByDefault() {
        let engine = AudioPlaybackManager(registerWithCoordinator: false)
        #expect(!engine.meteringEnabled)
        #expect(engine.outputLevel == 0)
    }
}

/// Les lois pures ne corrigent personne si les vues ne les lisent pas.
@Suite("Lecteur audio — compact, sans cadre, onde vive")
struct AudioPlayerCompactUnframedLiveSourceGuardTests {

    private func source(_ path: String) throws -> String {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return try String(contentsOf: url.appendingPathComponent(path), encoding: .utf8)
    }

    @Test("le pourcentage se pose au-dessus du disque sans allonger la colonne")
    func test_playControl_overlaysPercentAndReservesOnlyTheLack() throws {
        let control = try source("Sources/MeeshyUI/Media/AudioPlayerPlayControl.swift")
        #expect(control.contains(".overlay(alignment: .top) { overRing }"))
        #expect(control.contains(".overlay(alignment: .top) { underRing }"))
        #expect(control.contains("recipe.rowReserve("))
        #expect(!control.contains("VStack(spacing: 0) {\n            disc"))
    }

    @Test("le lecteur passe sa marge, lit le cadre et anime l'onde par le moteur")
    func test_player_wiring() throws {
        let player = try source("Sources/MeeshyUI/Media/AudioPlayerView.swift")
        #expect(player.contains("belowClearance:"))
        #expect(player.contains("aboveClearance: chromePlan.rowPadding("))
        #expect(player.contains("if chromePlan.drawsFrame"))
        #expect(player.contains("framed: Bool = true"))
        #expect(player.contains("animatesWaveWithLevel: Bool = false"))
        #expect(player.contains("AudioLiveWaveLaw.heights("))
        #expect(player.contains("player.outputLevel"))
        #expect(player.contains("player.meteringEnabled = "))
        let engine = try source("Sources/MeeshyUI/Media/AudioPlaybackManager.swift")
        #expect(engine.contains("updateMeters()"))
        #expect(engine.contains("isMeteringEnabled = meteringEnabled"))
    }
}

@Suite("AudioLiveWaveLaw — une voix normalisée bouge")
struct AudioLiveWaveContrastTests {

    @Test("entre 0,5 et 0,9 de niveau, une barre varie de plus d'un tiers de sa forme")
    func test_normalizedVoiceRange_isVisible() {
        let low = AudioLiveWaveLaw.heights(base: [28], level: 0.5)[0]
        let high = AudioLiveWaveLaw.heights(base: [28], level: 0.9)[0]
        #expect(high - low > 28 / 3)
    }
}
