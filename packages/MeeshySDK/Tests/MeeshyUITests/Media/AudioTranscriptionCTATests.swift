import Foundation
import Testing
@testable import MeeshyUI

/// #21889 (remplace #21749) — « Transcrire » est le SEUL bouton de
/// transcription, et il n'existe que tant qu'aucune transcription n'est
/// affichée. Une transcription affichée n'offre plus « Retranscrire ».
@Suite("AudioTranscriptionCTA.kind")
struct AudioTranscriptionCTATests {

    @Test("aucune transcription affichée -> Transcrire")
    func test_kind_noTranscriptionDisplayed_isTranscribe() {
        #expect(AudioTranscriptionCTA.kind(transcriptionDisplayed: false) == .transcribe)
    }

    @Test("transcription affichée -> aucun bouton, ni Transcrire ni Retranscrire (#21889)")
    func test_kind_transcriptionDisplayed_isNone() {
        #expect(AudioTranscriptionCTA.kind(transcriptionDisplayed: true) == nil)
    }

    @Test("le libellé lit sa clé du catalogue")
    func test_localizationKey_matchesCatalogKey() {
        #expect(AudioTranscriptionCTA.transcribe.localizationKey == "media.audio.transcribe")
        #expect(AudioTranscriptionCTA.transcribe.defaultLabel == "Transcrire")
    }

    @Test("aucune tenue n'offre plus de retranscription (#21889)", arguments: AudioPlayerChrome.allCases)
    func test_noChromeOffersRetranscription(chrome: AudioPlayerChrome) throws {
        let source = try String(contentsOf: AudioTranscriptionCTASourceGuardTests.packageRoot
            .appendingPathComponent("Sources/MeeshyUI/Media/AudioPlayerChrome.swift"), encoding: .utf8)
        #expect(!source.contains("showsRetranscribe"))
        #expect(AudioPlayerChromePlan.plan(for: chrome).showsTranscribeCTA == (chrome != .flatMinimal))
    }
}

/// Garde de source : la règle pure ne corrige personne si la vue ne la rend
/// pas. Aucune branche SwiftUI ne s'observe sans instancier l'arbre.
@Suite("AudioPlayerView — bouton de transcription en bas à droite, sans « Voir plus »")
struct AudioTranscriptionCTASourceGuardTests {

    static var packageRoot: URL {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url
    }

    private func transcriptionSource() throws -> String {
        let url = Self.packageRoot
            .appendingPathComponent("Sources/MeeshyUI/Media/AudioPlayerView+Transcription.swift")
        return try String(contentsOf: url, encoding: .utf8)
    }

    @Test("plus aucun « Voir plus » sous la transcription : le plein écran s'ouvre par la pastille de pourcentage")
    func test_noSeeMoreButton() throws {
        let source = try transcriptionSource()
        #expect(!source.contains("seeMoreButton"))
        #expect(!source.contains("media.audio.transcription.see_more"))
    }

    @Test("le bouton de transcription n'a plus d'icône devant son texte")
    func test_noLeadingIcon() throws {
        let source = try transcriptionSource()
        #expect(!source.contains("text.badge.plus"))
        #expect(!source.contains("\"arrow.clockwise\""))
    }

    @Test("aucun trait entre l'onde et la transcription, ni sous Transcrire, ni pendant l'attente (#21749)")
    func test_noDividerBetweenWaveformAndTranscription() throws {
        #expect(!(try transcriptionSource()).contains("slotDivider"))
        let player = try String(contentsOf: Self.packageRoot
            .appendingPathComponent("Sources/MeeshyUI/Media/AudioPlayerView.swift"), encoding: .utf8)
        let drawn = player.components(separatedBy: "\n")
            .filter { $0.trimmingCharacters(in: .whitespaces) == "slotDivider" }
        #expect(drawn.count == 2, "seuls la réponse citée et le pied gardent leur trait")
    }

    @Test("le lecteur ne porte plus aucun chemin de retranscription (#21889)")
    func test_noRetranscribePath() throws {
        let player = try String(contentsOf: Self.packageRoot
            .appendingPathComponent("Sources/MeeshyUI/Media/AudioPlayerView.swift"), encoding: .utf8)
        for source in [try transcriptionSource(), player] {
            #expect(!source.contains("retranscribeButton"))
            #expect(!source.contains("onRetranscribe"))
            #expect(!source.contains("isRetranscribing"))
        }
    }

    @Test("le bouton de transcription est aligné à droite et lit la loi du libellé")
    func test_trailingAlignedAndLabelLaw() throws {
        let source = try transcriptionSource()
        #expect(source.contains("alignment: .trailing"))
        #expect(source.contains("AudioTranscriptionCTA.kind(transcriptionDisplayed:"))
    }
}
