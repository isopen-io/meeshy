import Foundation
import Testing
@testable import MeeshyUI

/// #21749 — un seul bouton de transcription, dont le libellé dit ce qu'il
/// fera : « Transcrire » tant qu'aucune transcription n'est affichée,
/// « Retranscrire » dès qu'elle l'est.
@Suite("AudioTranscriptionCTA.kind")
struct AudioTranscriptionCTATests {

    @Test("aucune transcription affichée -> Transcrire")
    func test_kind_noTranscriptionDisplayed_isTranscribe() {
        #expect(AudioTranscriptionCTA.kind(transcriptionDisplayed: false) == .transcribe)
    }

    @Test("transcription affichée -> Retranscrire")
    func test_kind_transcriptionDisplayed_isRetranscribe() {
        #expect(AudioTranscriptionCTA.kind(transcriptionDisplayed: true) == .retranscribe)
    }

    @Test("chaque libellé lit sa propre clé du catalogue")
    func test_localizationKey_matchesCatalogKeys() {
        #expect(AudioTranscriptionCTA.transcribe.localizationKey == "media.audio.transcribe")
        #expect(AudioTranscriptionCTA.retranscribe.localizationKey == "media.audio.retranscribe")
    }

    @Test("le libellé par défaut est « Retranscrire », sans trait d'union")
    func test_defaultLabel_hasNoHyphen() {
        #expect(AudioTranscriptionCTA.transcribe.defaultLabel == "Transcrire")
        #expect(AudioTranscriptionCTA.retranscribe.defaultLabel == "Retranscrire")
    }
}

/// Garde de source : la règle pure ne corrige personne si la vue ne la rend
/// pas. Aucune branche SwiftUI ne s'observe sans instancier l'arbre.
@Suite("AudioPlayerView — bouton de transcription en bas à droite, sans « Voir plus »")
struct AudioTranscriptionCTASourceGuardTests {

    private static var packageRoot: URL {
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

    @Test("le bouton de transcription est aligné à droite et lit la loi du libellé")
    func test_trailingAlignedAndLabelLaw() throws {
        let source = try transcriptionSource()
        #expect(source.contains("alignment: .trailing"))
        #expect(source.contains("AudioTranscriptionCTA.kind(transcriptionDisplayed:"))
    }
}
