import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Un vocal traduit s'écoute, et la voix qu'on entend se nomme (#26429, loi 7).
@MainActor
final class VoiceOriginCaptionTests: XCTestCase {

    private let french = Locale(identifier: "fr_FR")

    private func voice(in language: String = "fr", url: String = "https://cdn.meeshy.me/fr.m4a", cloned: Bool = false) -> MessageTranslatedAudio {
        MessageTranslatedAudio(id: "t-\(language)", attachmentId: "a1", targetLanguage: language, url: url, transcription: "On se voit à sept heures",
                               durationMs: 12_000, format: "m4a", cloned: cloned, quality: 1, ttsModel: "tts")
    }

    private func track(_ attachmentId: String = "a1", language: String? = "fr", isTranslated: Bool = true, author: String = "Lucía Ortega") -> QueuedAudio {
        QueuedAudio(attachmentId: attachmentId, messageId: "m1", conversationId: "c1", fileUrl: "https://cdn.meeshy.me/fr.m4a", durationMs: 12_000,
                    senderName: author, senderAvatarURL: nil, receivedAt: Date(timeIntervalSince1970: 0),
                    trackLanguage: language, isTranslatedTrack: isTranslated)
    }

    private func words(_ track: QueuedAudio, among tracks: [MessageTranslatedAudio]) -> String? {
        HeardVoice(track: track, isPlaying: true, attachmentId: "a1")?.words(among: tracks, locale: french)
    }

    // MARK: - La voix

    func test_aClonedVoice_isNamedAfterItsAuthor() throws {
        let said = try XCTUnwrap(words(track(), among: [voice(cloned: true)]))
        XCTAssertTrue(said.contains("Lucía"), said)
        XCTAssertFalse(said.contains("Ortega"), said)
        XCTAssertTrue(said.contains("français"), said)
    }

    func test_aSyntheticVoice_neverPassesForACloneOfTheAuthor() throws {
        let synthetic = try XCTUnwrap(words(track(), among: [voice()]))
        XCTAssertFalse(synthetic.contains("Lucía"), synthetic)
        XCTAssertTrue(synthetic.contains("français"), synthetic)

        let nameless = try XCTUnwrap(words(track(author: " "), among: [voice(cloned: true)]))
        XCTAssertNotEqual(nameless, synthetic, "clonée se dit même sans le nom")
        XCTAssertEqual(words(track(), among: []), synthetic, "une piste inconnue ne se dit pas clonée")
    }

    func test_nothingIsSaid_ofTheAuthorsOwnVoice_ofAnotherPiece_orWhenNothingPlays() {
        XCTAssertNil(HeardVoice(track: track(isTranslated: false), isPlaying: true, attachmentId: "a1"))
        XCTAssertNil(HeardVoice(track: track("a2"), isPlaying: true, attachmentId: "a1"))
        XCTAssertNil(HeardVoice(track: track(), isPlaying: false, attachmentId: "a1"))
        XCTAssertNil(HeardVoice(track: track(language: nil), isPlaying: true, attachmentId: "a1"))
        XCTAssertNil(HeardVoice(track: nil, isPlaying: true, attachmentId: "a1"))
    }

    // MARK: - La marque

    private func message(_ content: String = "", mimeType: String = "audio/mp4") -> Message {
        Message(id: "m1", conversationId: "c1", senderId: "p-1", content: content, originalLanguage: "es",
                attachments: [MessageAttachment(id: "a1", fileName: "voix.m4a", mimeType: mimeType, fileSize: 1)])
    }

    private func listens(_ action: TranslationAction, _ message: Message, served: String = "es", voices: [MessageTranslatedAudio]) -> Bool {
        BubbleContent.listens(to: action, of: message, served: served, voices: voices)
    }

    func test_aVoiceMessage_isListenedTo_whenTheVoiceExists_orIsAskedFor() {
        XCTAssertTrue(listens(.translate(language: "fr", state: .ready), message(), voices: [voice()]))
        XCTAssertTrue(listens(.translate(language: "fr", state: .request), message(), voices: []))
        XCTAssertTrue(listens(.showOriginal, message(), served: "fr", voices: [voice()]))
    }

    func test_aTranslatedTranscriptWithoutAVoice_isRead() {
        XCTAssertFalse(listens(.translate(language: "fr", state: .ready), message(), voices: []))
        XCTAssertFalse(listens(.translate(language: "fr", state: .ready), message(), voices: [voice(url: "")]))
        XCTAssertFalse(listens(.showOriginal, message(), served: "fr", voices: [voice(in: "en")]))
    }

    func test_aVoiceMessageWithAText_andAPhoto_areRead() {
        XCTAssertFalse(listens(.translate(language: "fr", state: .request), message("Escucha"), voices: [voice()]))
        XCTAssertFalse(listens(.translate(language: "fr", state: .request), message(mimeType: "image/jpeg"), voices: []))
    }

    // MARK: - La marque cède aux drapeaux du lecteur (#26779)

    private func marked(_ action: TranslationAction, _ message: Message, served: String = "es", voices: [MessageTranslatedAudio]) -> TranslationAction {
        VoiceTranslationMark.shown(action, of: message, served: served, voices: voices)
    }

    func test_theReadersFlags_replaceTheMark_whenTheyOfferItsLanguage() {
        XCTAssertEqual(marked(.translate(language: "fr", state: .ready), message(), voices: [voice()]), TranslationAction.none)
        XCTAssertEqual(marked(.showOriginal, message(), served: "fr", voices: [voice()]), TranslationAction.none)
    }

    func test_aLanguageWithoutAVoice_keepsTheMark() {
        for state in [TranslationAction.State.ready, .request, .pending, .waiting, .failed, .unavailable] {
            let action: TranslationAction = .translate(language: "fr", state: state)
            XCTAssertEqual(marked(action, message(), voices: [voice(in: "en")]), action)
            XCTAssertEqual(marked(action, message(), voices: [voice(url: "")]), action)
        }
        XCTAssertEqual(marked(.showOriginal, message(), served: "fr", voices: [voice(in: "en")]), .showOriginal)
    }

    func test_aText_andATalkieNote_keepTheirMark() {
        let see: TranslationAction = .translate(language: "fr", state: .ready)
        XCTAssertEqual(marked(see, message("Escucha"), voices: [voice()]), see)
        let talkie = Message(id: "m1", conversationId: "c1", senderId: "p-1", content: "", originalLanguage: "es",
                             attachments: [MessageAttachment(id: "a1", fileName: "voix.m4a", mimeType: "audio/mp4", fileSize: 1, audioKind: .talkie)])
        XCTAssertEqual(marked(see, talkie, voices: [voice()]), see, "son lecteur ne montre pas de drapeaux")
    }

    func test_theBubbleOfAVoice_carriesNoMark_onlyWhenItsReaderOffersTheLanguage() {
        let offer = TranslationOffer(settings: .init(), interfaceLanguage: "fr", readerLanguages: ["fr"], canRequest: true)
        func action(_ voices: [MessageTranslatedAudio]) -> TranslationAction? {
            BubbleContent(message: message(), translations: [], preferredTranslation: nil, translatedAudios: voices,
                          translationOffer: offer, currentUserId: "me").translation?.action
        }
        XCTAssertEqual(action([voice()]), TranslationAction.none)
        XCTAssertEqual(action([]), .translate(language: "fr", state: .request))
    }

    func test_theMark_andItsNamedAction_sayListen() throws {
        let see: TranslationAction = .translate(language: "fr", state: .ready)
        let listen = MeeshyTranslationMarkWords.listen(in: "fr", locale: french)
        XCTAssertNotEqual(listen, MeeshyTranslationMarkWords.see(in: "fr", locale: french))
        XCTAssertEqual(try XCTUnwrap(TranslationMarkReading(see, listens: true, locale: french)).verb, listen)
        XCTAssertEqual(TranslationAccessibilityActions(action: see, listens: true, onToggle: { _ in }, onExplore: nil).offers(locale: french).map(\.name), [listen])

        let original = try XCTUnwrap(TranslationMarkReading(.showOriginal, listens: true, locale: french))
        XCTAssertEqual(original.spokenVerb(locale: french), MeeshyTranslationMarkWords.listenOriginal(locale: french))
        XCTAssertEqual(original.tap, .show(nil))
    }

    func test_whatRunsOrFailed_keepsItsWord() throws {
        for state in [TranslationAction.State.pending, .waiting, .failed, .unavailable] {
            let action: TranslationAction = .translate(language: "fr", state: state)
            XCTAssertEqual(TranslationMarkReading(action, listens: true, locale: french), TranslationMarkReading(action, locale: french))
        }
    }
}
