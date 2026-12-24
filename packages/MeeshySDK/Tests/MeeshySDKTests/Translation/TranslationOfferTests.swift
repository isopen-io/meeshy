import Foundation
import Testing
@testable import MeeshySDK

/// « Voir en français » sous un contenu (#26314) : les mêmes réponses que `message-translation.test.ts` du web.
@Suite("TranslationOffer")
struct TranslationOfferTests {

    private static func offer(
        account: TranslationDisplay.Setting = .unset, canRequest: Bool = true, running: [String] = []
    ) -> TranslationOffer {
        TranslationOffer(settings: .init(account: account), interfaceLanguage: "fr", readerLanguages: ["fr", "en"],
                         canRequest: canRequest, runningLanguages: running)
    }

    private static func action(_ offer: TranslationOffer, from original: String? = "es", there: [String] = [], chosen: String? = nil) -> TranslationAction {
        offer.action(kind: .message, originalLanguage: original, languages: there, chosen: chosen)
    }

    @Test("le choix tient tant que la version est là, ou arrive ; l'original choisi tient toujours")
    func offer_standingChoice() {
        let offer = Self.offer(running: ["de"])
        #expect(offer.standingChoice("fr", originalLanguage: "es", languages: ["fr"]) == "fr")
        #expect(offer.standingChoice("de", originalLanguage: "es", languages: []) == "de")
        #expect(offer.standingChoice("es", originalLanguage: "es", languages: []) == "es")
        #expect(offer.standingChoice("fr", originalLanguage: "es", languages: []) == nil)
        #expect(offer.standingChoice(nil, originalLanguage: "es", languages: ["fr"]) == nil)
    }

    @Test("une langue que la personne ne lit pas : prête, à demander, ou rien sans moteur")
    func offer_followsWhatIsThere() {
        #expect(Self.action(Self.offer(), there: ["fr"]) == .translate(language: "fr", state: .ready))
        #expect(Self.action(Self.offer()) == .translate(language: "fr", state: .request))
        #expect(Self.action(Self.offer(canRequest: false)) == .none)
        #expect(Self.action(Self.offer(), from: "en", there: ["fr"]) == .none)
        #expect(Self.action(Self.offer(), from: nil, there: ["fr"]) == .none)
    }

    @Test("une demande en route se dit, sur la langue choisie comme sur la langue proposée")
    func offer_saysWhatIsRunning() {
        #expect(Self.action(Self.offer(running: ["fr"])) == .translate(language: "fr", state: .pending))
        #expect(Self.action(Self.offer(running: ["de"]), chosen: "de") == .translate(language: "de", state: .pending))
    }

    @Test("une demande échouée se repropose, elle n'attend pas sans fin")
    func offer_afterAFailure() {
        #expect(Self.action(Self.offer(), chosen: "fr") == .translate(language: "fr", state: .request))
    }

    @Test("la version choisie rend l'original ; l'original choisi garde le chemin du retour")
    func offer_afterAChoice() {
        #expect(Self.action(Self.offer(), there: ["fr"], chosen: "fr") == .showOriginal)
        #expect(Self.action(Self.offer(account: .translated), there: ["fr"]) == .showOriginal)
        #expect(Self.action(Self.offer(account: .translated), there: ["fr"], chosen: "ES") == .translate(language: "fr", state: .ready))
    }
}
