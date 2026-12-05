import Foundation
import Testing
@testable import MeeshyUI

/// #21889 — une note qui ne dit que son avancement (le talkie, décidé par
/// l'app) : le décompte du temps restant, le pourcentage sous l'anneau et la
/// durée totale. Ni transcription, ni Transcrire, ni vitesse, ni langues.
@Suite("AudioPlayerChromePlan.progressOnly")
struct AudioPlayerProgressOnlyPlanTests {

    @Test("la tenue d'avancement retire tout ce qui n'est pas l'avancement", arguments: AudioPlayerChrome.allCases)
    func test_progressOnly_dropsEverythingButProgress(chrome: AudioPlayerChrome) {
        let plan = AudioPlayerChromePlan.plan(for: chrome).progressOnly()
        #expect(plan.showsOnlyProgress)
        #expect(!plan.showsRightChips)
        #expect(!plan.showsLanguageStrip)
        #expect(!plan.showsTranscribeCTA)
        #expect(!plan.rendersTranscription)
        #expect(!plan.showsSpeedChip(forcesSpeed: false))
        #expect(!plan.showsSpeedChip(forcesSpeed: true), "même un fichier audio ne montre pas sa vitesse dans cette tenue")
    }

    @Test("la tenue d'avancement garde le fond de la tenue d'origine", arguments: AudioPlayerChrome.allCases)
    func test_progressOnly_keepsBackground(chrome: AudioPlayerChrome) {
        let base = AudioPlayerChromePlan.plan(for: chrome)
        #expect(base.progressOnly().showsCardBackground == base.showsCardBackground)
    }

    @Test("sans la tenue d'avancement, rien ne change", arguments: AudioPlayerChrome.allCases)
    func test_defaultPlans_renderTranscriptionAndNeverProgressOnly(chrome: AudioPlayerChrome) {
        let plan = AudioPlayerChromePlan.plan(for: chrome)
        #expect(!plan.showsOnlyProgress)
        #expect(plan.rendersTranscription)
        #expect(plan.showsSpeedChip(forcesSpeed: true))
        #expect(plan.showsSpeedChip(forcesSpeed: false) == plan.showsRightChips)
    }
}

@Suite("AudioWaveformChipLaw — note d'avancement")
struct AudioProgressOnlyCounterLawTests {

    @Test("au repos, le centre se tait : la durée totale est déjà écrite à droite")
    func test_counter_atRest_isNil() {
        #expect(AudioWaveformChipLaw.progressOnlyCountdown(total: 9, elapsed: 0, fraction: 0) == nil)
    }

    @Test("en lecture, le centre décompte le temps restant")
    func test_counter_playing_isRemaining() {
        let en = Locale(identifier: "en_US")
        #expect(AudioWaveformChipLaw.progressOnlyCountdown(total: 9, elapsed: 4, fraction: 0.44, locale: en)
            == AudioWaveformChipLaw.countdownLabel(total: 9, elapsed: 4, locale: en))
    }

    @Test("une durée inconnue ne décompte rien")
    func test_counter_unknownTotal_isNil() {
        #expect(AudioWaveformChipLaw.progressOnlyCountdown(total: 0, elapsed: 4, fraction: 0.5) == nil)
    }
}

/// La loi pure ne corrige personne si le lecteur ne la lit pas.
@Suite("AudioPlayerView — la note d'avancement est rendue")
struct AudioPlayerProgressOnlySourceGuardTests {

    private func playerSource() throws -> String {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return try String(contentsOf: url.appendingPathComponent("Sources/MeeshyUI/Media/AudioPlayerView.swift"), encoding: .utf8)
    }

    @Test("le lecteur prend l'option, dérive son plan et lit les lois")
    func test_playerReadsProgressOnly() throws {
        let source = try playerSource()
        #expect(source.contains("progressOnly: Bool = false"))
        #expect(source.contains(".progressOnly()"))
        #expect(source.contains("chromePlan.rendersTranscription"))
        #expect(source.contains("chromePlan.showsSpeedChip(forcesSpeed:"))
        #expect(source.contains("AudioWaveformTotalDuration"))
    }
}
