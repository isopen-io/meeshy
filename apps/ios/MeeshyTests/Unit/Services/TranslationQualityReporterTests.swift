import MeeshySDK
import XCTest
@testable import Meeshy

/// Ce qu'on fait d'une traduction se compte par paire de langues, sans contenu (#26319).
@MainActor
final class TranslationQualityReporterTests: XCTestCase {

    private static func waitUntil(_ condition: () -> Bool) async throws {
        for _ in 0..<200 where !condition() { try await Task.sleep(for: .milliseconds(5)) }
    }

    private static func content(translations: [String: String] = ["fr": "Bonjour"], isProtected: Bool = false) -> TranslatableContent {
        TranslatableContent(
            target: .init(kind: .comment, id: "c1"), place: .post(postId: "p1", commentId: "c1"), kind: .comment,
            text: "Hello", originalLanguage: "en", translations: translations, isProtected: isProtected
        )
    }

    private static func makeSocial(_ quality: MockTranslationQualityService) -> SocialTranslation {
        SocialTranslation(
            center: .isolated(quality: quality), store: TranslationDisplayStore(suiteName: "meeshy.tests.quality.\(UUID().uuidString)"),
            socket: MockSocialSocket(), reader: { MeeshyUser(id: "lecteur", username: "lecteur", systemLanguage: "fr") },
            interfaceLanguage: { "fr" }, reread: { _, _ in nil }
        )
    }

    func test_reportIncorrect_carriesOnlyTheLanguagesTheEngineAndTheKind_andThanks() async throws {
        let service = MockTranslationQualityService()
        var thanked = 0
        let sut = TranslationQualityReporter(service: service, thank: { thanked += 1 })

        sut.reportIncorrect(TranslationReading(contentId: "m1", kind: .message, originalLanguage: "en", language: "fr"))
        try await Self.waitUntil { !service.sent.isEmpty }

        XCTAssertEqual(service.sent, [TranslationQualityReport(signal: .incorrect, sourceLanguage: "en", targetLanguage: "fr", kind: .message)])
        let json = try JSONEncoder().encode(service.sent[0])
        XCTAssertFalse(String(decoding: json, as: UTF8.self).contains("m1"))
        XCTAssertEqual(thanked, 1)
    }

    func test_showingThenLeavingATranslation_countsEachOnce() async throws {
        let service = MockTranslationQualityService()
        let sut = Self.makeSocial(service)
        let content = Self.content()

        sut.show("fr", of: content)
        sut.show(nil, of: content)
        sut.show("fr", of: content)
        try await Self.waitUntil { service.sent.count == 2 }

        XCTAssertEqual(Set(service.sent.map(\.signal)), [.shown, .returned])
        XCTAssertEqual(service.sent.count, 2)
        XCTAssertEqual(Set(service.sent.map(\.targetLanguage)), ["fr"])
    }

    func test_aMissingTranslation_isCountedByTheServer_notHere() async throws {
        let service = MockTranslationQualityService()
        let sut = Self.makeSocial(service)

        sut.show("fr", of: Self.content(translations: [:]))
        try await Task.sleep(for: .milliseconds(40))

        XCTAssertEqual(service.sent, [])
    }

    func test_incorrectReport_isAbsent_onTheOriginal_andOnProtectedContent() {
        let service = MockTranslationQualityService()
        let sut = Self.makeSocial(service)
        XCTAssertNil(sut.incorrectReport(for: Self.content()))

        sut.show("fr", of: Self.content())
        XCTAssertNotNil(sut.incorrectReport(for: Self.content()))
        XCTAssertNil(sut.incorrectReport(for: Self.content(isProtected: true)))
    }
}
