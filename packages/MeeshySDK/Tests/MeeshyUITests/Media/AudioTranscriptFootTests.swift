import Foundation
import Testing
@testable import MeeshyUI
import MeeshySDK

/// Le pied d'une transcription (#26780) : quelles langues il offre, laquelle il dit active, et quel drapeau il montre.
@Suite("AudioTranscriptFoot")
struct AudioTranscriptFootTests {

    private func track(_ language: String, url: String = "https://x/a.mp3") -> MessageTranslatedAudio {
        MessageTranslatedAudio(id: "ta-\(language)", attachmentId: "att", targetLanguage: language, url: url,
                               transcription: "", durationMs: 1000, format: "mp3", cloned: false,
                               quality: 0.8, ttsModel: "chatterbox", segments: [])
    }

    @Test("la langue parlée d'abord, puis chaque piste traduite")
    func test_offersEveryLanguageOfTheAudio() {
        #expect(AudioPlayerView.offeredLanguages(origin: "fr", translatedAudios: [track("en"), track("de")]) == ["fr", "de", "en"])
    }

    @Test("une piste sans fichier ne s'écoute pas : elle n'est pas offerte")
    func test_aTrackWithoutAFileIsNotOffered() {
        #expect(AudioPlayerView.offeredLanguages(origin: "fr", translatedAudios: [track("en", url: "")]) == [])
    }

    @Test("sans hôte qui offre le choix, aucun drapeau")
    func test_withoutAChoice_noFlag() {
        #expect(AudioPlayerView.offeredLanguages(origin: nil, translatedAudios: [track("en")]) == [])
    }

    @Test("la langue écoutée est celle de la piste choisie, sinon la langue parlée")
    func test_heardLanguage_followsTheTrack() {
        #expect(AudioPlayerView.heardLanguage(selected: "EN", origin: "fr", translatedAudios: [track("en")]) == "en")
        #expect(AudioPlayerView.heardLanguage(selected: "orig", origin: "fr", translatedAudios: [track("en")]) == "fr")
        #expect(AudioPlayerView.heardLanguage(selected: "de", origin: "fr", translatedAudios: [track("en")]) == "fr")
    }

    @Test("un seul drapeau est actif, région ou pas")
    func test_isActive_comparesLanguages() {
        #expect(AudioTranscriptFoot.isActive("fr", heard: "fr-FR"))
        #expect(!AudioTranscriptFoot.isActive("en", heard: "fr"))
        #expect(!AudioTranscriptFoot.isActive("fr", heard: nil))
    }

    @MainActor
    @Test("une langue connue a son drapeau, une langue régionale celui de sa base, une inconnue son code court")
    func test_flag_fallsBackToTheShortCode() {
        #expect(LanguageDisplay.flag(for: "pt-BR") == LanguageDisplay.flag(for: "pt"))
        #expect(!AudioTranscriptFoot.isWritten(LanguageDisplay.flag(for: "wo")))
        #expect(LanguageDisplay.flag(for: "xyz") == "XYZ")
        #expect(AudioTranscriptFoot.isWritten("XYZ"))
        #expect(LanguageDisplay.flag(for: " ") == "?")
    }
}

/// Le pied n'existe que rendu par une vue : la garde lit la source.
@Suite("AudioPlayerView — le pied de la transcription est monté")
struct AudioTranscriptFootWiringGuardTests {

    private func source(_ file: String) throws -> String {
        let package = (0..<4).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        return try String(contentsOf: package.appendingPathComponent("Sources/MeeshyUI/Media/\(file)"), encoding: .utf8)
    }

    private func body(of declaration: String, in source: String) throws -> String {
        let start = try #require(source.range(of: declaration), "\(declaration) introuvable")
        let end = try #require(source.range(of: "\n    }\n", range: start.upperBound..<source.endIndex))
        return String(source[start.lowerBound..<end.lowerBound])
    }

    @Test("le pied suit les deux tenues, hors de leurs branches : il reste là quand le texte est masqué")
    func test_theFootFollowsEveryState() throws {
        let transcription = try source("AudioPlayerView+Transcription.swift")
        let section = try body(of: "var transcriptSection: some View", in: transcription)
        let foot = try #require(section.range(of: "\n        transcriptFoot("), "le pied n'est plus au premier niveau du bloc")
        for block in ["flatTranscriptionBlock(", " transcriptionBlock("] {
            let range = try #require(section.range(of: block))
            #expect(range.lowerBound < foot.lowerBound, "le pied passe SOUS la transcription")
        }
        #expect(try source("AudioPlayerView.swift").contains("transcriptSection"))
    }

    @Test("un seul dépliant, au pied, pour les deux tenues")
    func test_thereIsOneUnfoldButton() throws {
        let transcription = try source("AudioPlayerView+Transcription.swift")
        #expect(!transcription.contains("chevron."))
        let foot = try source("AudioTranscriptFoot.swift")
        #expect(foot.contains("audio.transcript.show.a11y"))
        #expect(foot.contains("audio.transcript.hide.a11y"))
    }

    @Test("le dépliage appartient à un vocal : une cellule recyclée ne déplie pas le suivant")
    func test_theUnfoldedStateIsKeyedByTheVoice() throws {
        let toggle = try body(of: "private func toggleTranscript()", in: try source("AudioPlayerView+Transcription.swift"))
        #expect(toggle.contains("unfoldedTranscriptId = isTranscriptUnfolded ? nil : attachment.id"))
    }

    @Test("changer de langue ne touche pas au dépliage")
    func test_switchingLanguageKeepsTheFold() throws {
        let change = try body(of: "private func switchToLanguage(_ code: String)", in: try source("AudioPlayerView.swift"))
        #expect(!change.contains("unfoldedTranscriptId"))
    }
}
