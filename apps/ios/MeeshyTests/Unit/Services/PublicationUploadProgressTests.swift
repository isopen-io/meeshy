import XCTest
@testable import Meeshy

/// #26958 — la part envoyée d'une publication, telle que l'auteur la lit.
@MainActor
final class PublicationUploadProgressTests: XCTestCase {

    func test_fraction_countsTheFilesOfAPreviousAttempt() {
        let meter = PublicationUploadMeter(fileSizes: [300, 700], alreadyUploaded: [0])
        XCTAssertEqual(meter.fraction(sent: 0), 0.3, accuracy: 0.0001)
        XCTAssertEqual(meter.fraction(sent: 350), 0.65, accuracy: 0.0001)
    }

    func test_fraction_staysBetweenZeroAndOne() {
        XCTAssertEqual(PublicationUploadMeter(fileSizes: [], alreadyUploaded: []).fraction(sent: 10), 0)
        XCTAssertEqual(PublicationUploadMeter(fileSizes: [100], alreadyUploaded: []).fraction(sent: 250), 1)
    }

    func test_store_forgetsAPublicationOnceSent() {
        let store = PublicationUploadProgressStore()
        store.note(0.5, for: "a")
        store.note(0.2, for: "b")
        store.finish("a")
        XCTAssertEqual(store.fractions, ["b": 0.2])
    }

    func test_dispatcher_tellsTheScreenWhatIsSent() throws {
        let code = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Services/OutboxDispatcher+Publications.swift"))
        XCTAssertTrue(code.contains("PublicationUploadProgressStore.follow("))
        XCTAssertTrue(code.contains("PublicationUploadProgressStore.shared.finish(payload.clientMutationId)"))
    }
}
