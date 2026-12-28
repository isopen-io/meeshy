import Foundation
import Testing
@testable import MeeshySDK

/// « Voir en français » sous une publication, un commentaire ou une légende (#26315).
@Suite("TranslatableContent")
struct TranslatableContentTests {

    private static func content(_ translations: [String: String] = [:], original: String? = "es") -> TranslatableContent {
        TranslatableContent(target: .init(kind: .post, id: "p1"), place: .post(postId: "p1", commentId: nil), kind: .post,
                            text: "Hola", originalLanguage: original, translations: translations)
    }

    private static func offer(running: [String] = []) -> TranslationOffer {
        var ledger = TranslationRequestLedger()
        let content = Self.content()
        for language in running {
            ledger.begin(content.target, language: language, place: content.place, engine: .meeshy, mayReachServer: true, now: Date())
        }
        return TranslationOffer(settings: .init(), interfaceLanguage: "fr", readerLanguages: ["fr", "en"], canRequest: true,
                                requests: ledger.entries(for: content.target))
    }

    @Test("sans choix ni réglage, l'original se lit même quand une traduction est là")
    func content_showsTheOriginalByDefault() {
        let content = Self.content(["fr": "Bonjour"])
        let language = content.displayedLanguage(chosen: nil, offer: Self.offer(), automatic: [])
        #expect(language == nil)
        #expect(content.text(in: language) == "Hola")
        #expect(content.action(chosen: nil, offer: Self.offer()) == .translate(language: "fr", state: .ready))
    }

    @Test("la langue choisie se montre, l'original se rend")
    func content_followsTheChoice() {
        let content = Self.content(["fr": "Bonjour"])
        #expect(content.displayedLanguage(chosen: "fr", offer: Self.offer(), automatic: []) == "fr")
        #expect(content.text(in: "FR") == "Bonjour")
        #expect(content.displayedLanguage(chosen: "es", offer: Self.offer(), automatic: ["fr"]) == nil)
    }

    @Test("une version en route laisse l'original en place, et l'action le dit")
    func content_waitsOnTheOriginal() {
        let offer = Self.offer(running: ["fr"])
        #expect(Self.content(["en": "Hello"]).displayedLanguage(chosen: "fr", offer: offer, automatic: ["en"]) == nil)
        #expect(Self.content().action(chosen: "fr", offer: offer) == .translate(language: "fr", state: .pending))
    }

    @Test("une demande qui a échoué rend la main au réglage")
    func content_dropsAChoiceNothingAwaits() {
        #expect(Self.content(["en": "Hello"]).displayedLanguage(chosen: "de", offer: Self.offer(), automatic: ["en"]) == "en")
    }

    @Test("ce qui arrive à l'écran s'ajoute ; une version vide n'en est pas une")
    func content_addsWhatArrives() {
        let content = Self.content(["de": ""])
        #expect(content.isMissing("de"))
        #expect(!content.isMissing("es"))
        #expect(!content.adding(["de": "Hallo"]).isMissing("de"))
    }

    @Test("un contenu sans texte n'offre rien")
    func content_withoutTextOffersNothing() {
        var content = Self.content(["fr": "Bonjour"])
        content.text = "  "
        #expect(content.action(chosen: nil, offer: Self.offer()) == .none)
    }

    @Test("une légende et le texte de sa publication gardent chacun leurs demandes")
    func ledger_keepsEachTargetApart() {
        var ledger = TranslationRequestLedger()
        let place = TranslationRequestLedger.Place.post(postId: "p1", commentId: nil)
        let caption = TranslationRequest.Target(kind: .mediaCaption, id: "m1")
        ledger.begin(.init(kind: .post, id: "p1"), language: "fr", place: place, engine: .meeshy, mayReachServer: true, now: Date())
        ledger.begin(caption, language: "de", place: place, engine: .meeshy, mayReachServer: true, now: Date())
        #expect(ledger.requests(for: caption).map(\.targetLanguage) == ["de"])
        #expect(ledger.requests(forContent: "p1").count == 2)
    }

    @Test func aVoice_servesTheTrackOfTheChosenLanguage_andTheOriginalTrackOtherwise() {
        let voice = TranslatableContent(
            target: .init(kind: .postMedia, id: "m1"), place: .post(postId: "p1", commentId: nil), kind: .voice,
            text: "original.m4a", originalLanguage: "en", translations: ["fr": "fr.m4a"], isRequestable: false
        )

        #expect(voice.text(in: nil) == "original.m4a")
        #expect(voice.text(in: "FR") == "fr.m4a")
        #expect(voice.isMissing("es"))
    }
}
