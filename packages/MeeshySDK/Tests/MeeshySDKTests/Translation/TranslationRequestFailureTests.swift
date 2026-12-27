import Foundation
import Testing
@testable import MeeshySDK

/// Ce que vaut une erreur d'envoi d'une demande de traduction (#26314).
@Suite("TranslationRequest.Failure.reading")
struct TranslationRequestFailureTests {

    @Test("sans réponse du serveur, rien n'a échoué : la demande repartira")
    func reading_noAnswer() {
        #expect(TranslationRequest.Failure.reading(MeeshyError.server(statusCode: 0, message: "")) == nil)
        #expect(TranslationRequest.Failure.reading(CancellationError()) == nil)
    }

    @Test("un frein n'est pas un échec : la demande repart une fois la minute passée")
    func reading_throttled() {
        let throttled = MeeshyError.server(statusCode: 429, message: "Trop de requetes")
        #expect(TranslationRequest.Failure.reading(throttled) == nil)
        #expect(TranslationRequest.Failure.isThrottled(throttled))
        #expect(!TranslationRequest.Failure.isThrottled(MeeshyError.server(statusCode: 0, message: "")))
        #expect(!TranslationRequest.Failure.isThrottled(MeeshyError.server(statusCode: 500, message: "")))
    }

    @Test("un refus se lit par son code, ou par son statut")
    func reading_refusals() {
        let consent = Data(#"{"success":false,"error":"x","code":"TRANSLATION_REQUESTER_CONSENT_REQUIRED"}"#.utf8)
        #expect(TranslationRequest.Failure.reading(MeeshyError.forbidden(reason: nil, body: consent)) == .consentRequired)
        #expect(TranslationRequest.Failure.reading(MeeshyError.forbidden(reason: nil, body: nil)) == .notAllowed)
        #expect(TranslationRequest.Failure.reading(MeeshyError.server(statusCode: 404, message: "")) == .contentGone)
        #expect(TranslationRequest.Failure.reading(MeeshyError.server(statusCode: 422, message: "")) == .unsupportedPair)
        #expect(TranslationRequest.Failure.reading(MeeshyError.server(statusCode: 500, message: "")) == .unavailable)
    }
}
