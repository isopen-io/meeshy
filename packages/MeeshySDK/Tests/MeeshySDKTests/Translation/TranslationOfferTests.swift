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
                         canRequest: canRequest, requests: running.map { entry(to: $0) })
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

    // MARK: - Les demandes de l'appareil et le réseau (#26426)

    private static let at = Date(timeIntervalSince1970: 1_800_000_000)

    private static func entry(
        _ state: TranslationRequest.State = .pending, to language: String = "fr", engine: TranslationEngine = .meeshy,
        stages: [TranslationRequest.Stage] = [.init(kind: .text, state: .pending)],
        failure: TranslationRequest.Failure? = nil, isUnsent: Bool = false
    ) -> TranslationRequestLedger.Entry {
        TranslationRequestLedger.Entry(
            request: TranslationRequest(
                target: .init(kind: .message, id: "m1"), sourceLanguage: "es", targetLanguage: language, contentVersion: "v1",
                engine: engine, stages: stages, state: state, failure: failure, requestedAt: at, updatedAt: at
            ),
            place: nil, isAnnounced: false, isUnsent: isUnsent
        )
    }

    private static func offer(
        requests: [TranslationRequestLedger.Entry], canRequest: Bool = true, isOnline: Bool = true
    ) -> TranslationOffer {
        TranslationOffer(settings: .init(), interfaceLanguage: "fr", readerLanguages: ["fr", "en"],
                         canRequest: canRequest, requests: requests, isOnline: isOnline)
    }

    @Test("une demande qui court se dit en cours, avec son étape et sa mesure")
    func offer_saysTheRunningStage() {
        let voice: [TranslationRequest.Stage] = [
            .init(kind: .transcription, state: .ready), .init(kind: .text, state: .ready), .init(kind: .voice, state: .running, progress: 0.25)
        ]
        #expect(Self.action(Self.offer(requests: [Self.entry()]), chosen: "fr") == .translate(language: "fr", state: .pending))
        #expect(Self.action(Self.offer(requests: [Self.entry(.running, stages: voice)]), chosen: "fr")
                == .translate(language: "fr", state: .pending, stage: .voice, progress: 0.25))
    }

    @Test("gardée sur l'appareil, hors ligne, elle attend le réseau ; le réseau revenu, elle court")
    func offer_waitsForTheNetwork() {
        let kept = [Self.entry(isUnsent: true)]
        #expect(Self.action(Self.offer(requests: kept, isOnline: false), chosen: "fr") == .translate(language: "fr", state: .waiting))
        #expect(Self.action(Self.offer(requests: kept), chosen: "fr") == .translate(language: "fr", state: .pending))
    }

    @Test("ce que l'appareil traduit lui-même n'attend pas le réseau")
    func offer_deviceNeverWaits() {
        let offer = Self.offer(requests: [Self.entry(engine: .device, isUnsent: true)], isOnline: false)
        #expect(Self.action(offer, chosen: "fr") == .translate(language: "fr", state: .pending))
    }

    @Test("après un échec le choix tombe, et la marque dit de réessayer tant que la demande est gardée")
    func offer_saysAFailureToRetry() {
        let failed = Self.offer(requests: [Self.entry(.failed, failure: .timeout)])
        #expect(Self.action(failed, chosen: "fr") == .translate(language: "fr", state: .failed))
        #expect(Self.action(failed) == .translate(language: "fr", state: .failed))
        #expect(failed.standingChoice("fr", originalLanguage: "es", languages: []) == nil)
    }

    @Test("un échec définitif, ou plus aucun droit de demander : indisponible")
    func offer_saysWhatIsUnavailable() {
        for failure in [TranslationRequest.Failure.unsupportedPair, .notAllowed, .contentGone] {
            #expect(Self.action(Self.offer(requests: [Self.entry(.failed, failure: failure)]), chosen: "fr")
                    == .translate(language: "fr", state: .unavailable), "\(failure)")
        }
        #expect(Self.action(Self.offer(requests: [Self.entry(.failed, failure: .timeout)], canRequest: false), chosen: "fr")
                == .translate(language: "fr", state: .unavailable))
    }

    @Test("la version arrivée, la demande ne dit plus rien : on lit le français, l'original est à un geste")
    func offer_theArrivedVersionWins() {
        #expect(Self.action(Self.offer(requests: [Self.entry(.failed, failure: .timeout)]), there: ["fr"], chosen: "fr") == .showOriginal)
    }

    @Test("l'échec d'une autre langue, choisie dans la feuille, ne change pas ce que la marque propose")
    func offer_ignoresTheFailureOfAnotherLanguage() {
        #expect(Self.action(Self.offer(requests: [Self.entry(.failed, to: "de", failure: .timeout)]), chosen: "de")
                == .translate(language: "fr", state: .request))
    }
}
