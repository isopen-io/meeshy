import XCTest
@testable import Meeshy
import MeeshySDK

@MainActor
final class VoiceConsentGateTests: XCTestCase {

    private struct ConsentRouteDown: Error {}

    func test_isKnownGranted_readsConfirmedPreference() {
        XCTAssertTrue(VoiceConsentGate(knownGranted: { true }).isKnownGranted)
        XCTAssertFalse(VoiceConsentGate(knownGranted: { false }).isKnownGranted)
    }

    func test_fetchMissing_mapsHasConsentFalseToTrue_andErrorToFalse() async {
        let withoutConsent = await VoiceConsentGate(fetchHasConsent: { false }).fetchMissing()
        let withConsent = await VoiceConsentGate(fetchHasConsent: { true }).fetchMissing()
        let onFailure = await VoiceConsentGate(fetchHasConsent: { throw ConsentRouteDown() }).fetchMissing()

        XCTAssertTrue(withoutConsent)
        XCTAssertFalse(withConsent)
        XCTAssertFalse(onFailure, "fail-safe : on ne redemande pas un consentement sur une panne réseau")
    }

    /// #26306 — ce que la transcription exige est l'accord sur les données de voix. Un compte qui l'a donné sans
    /// profil vocal ne doit plus être invité.
    func test_holdsVoiceData_readsTheVoiceDataPurpose_neverTheVoiceProfile() {
        XCTAssertTrue(VoiceConsentGate.holdsVoiceData([Self.entry(.voiceData, true), Self.entry(.voiceProfile, false)]))
        XCTAssertFalse(VoiceConsentGate.holdsVoiceData([Self.entry(.voiceData, false), Self.entry(.dataProcessing, true)]))
        XCTAssertFalse(VoiceConsentGate.holdsVoiceData([]))
    }

    private static func entry(_ purpose: ConsentPurpose, _ granted: Bool) -> ConsentEntry {
        ConsentEntry(purpose: purpose.rawValue, granted: granted, grantedAt: nil, policyVersion: ConsentPolicy.defaultVersion)
    }

    /// « Activer » ne demande que les données de voix : le clonage est refusé sans date de naissance ou avant 18 ans.
    func test_grant_byDefault_asksForVoiceData_neverForCloning() throws {
        let gate = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/ViewModels/Conversation/VoiceConsentGate.swift")

        XCTAssertTrue(gate.contains("grantVoiceDataConsent()"))
        XCTAssertTrue(gate.contains(".voiceDataConsentGranted"))
        XCTAssertFalse(gate.contains("grantVoiceAutoTranslationConsent()"))
        XCTAssertFalse(gate.contains(".voiceConsentGranted"))
    }

    func test_grant_propagatesThrowingRoute() async {
        let gate = VoiceConsentGate(route: { throw ConsentRouteDown() })

        do {
            try await gate.grant()
            XCTFail("l'échec de la route d'octroi doit remonter")
        } catch {
            XCTAssertTrue(error is ConsentRouteDown)
        }
    }
}
