import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI

@MainActor
final class TranslationAnnouncerTests: XCTestCase {

    private func entry(_ id: String, _ state: TranslationRequest.State) -> TranslationRequestLedger.Entry {
        .init(request: .fixture(.init(kind: .message, id: id), state: state),
              place: .message(conversationId: "c1", messageId: id), isAnnounced: false, isUnsent: false)
    }

    private struct Case {
        let id: String
        let state: TranslationRequest.State
        var isVisible = false
        var isProtected = false
    }

    @MainActor
    private final class Record {
        nonisolated deinit {}
        var shown: [TranslationAnnouncer.Pill] = []
        var opened: [String] = []
    }

    private func pills(_ cases: [Case]) async throws -> Record {
        let record = Record()
        let sut = TranslationAnnouncer(show: { pill, open in
            record.shown.append(pill)
            open()
        })
        for one in cases {
            sut.announce(entry(one.id, one.state), isVisible: one.isVisible, isProtected: one.isProtected,
                         see: { record.opened.append("contenu \(one.id)") }, retry: { record.opened.append("feuille \(one.id)") })
        }
        try await Task.sleep(for: TranslationAnnouncer.grouping + .milliseconds(200))
        return record
    }

    func test_ready_isASuccessThatOpensTheContent() async throws {
        let said = try await pills([Case(id: "m1", state: .ready)])
        XCTAssertEqual(said.shown.map(\.tone), [.success])
        XCTAssertEqual(said.opened, ["contenu m1"])
    }

    func test_partial_isAWarningThatOpensTheContent() async throws {
        let said = try await pills([Case(id: "m1", state: .partial)])
        XCTAssertEqual(said.shown.map(\.tone), [.warning])
        XCTAssertEqual(said.opened, ["contenu m1"])
    }

    func test_failed_isAnErrorThatOpensTheSheet() async throws {
        let said = try await pills([Case(id: "m1", state: .failed)])
        XCTAssertEqual(said.shown.map(\.tone), [.error])
        XCTAssertEqual(said.opened, ["feuille m1"])
    }

    func test_visibleOrProtectedContent_staysSilent() async throws {
        let said = try await pills([Case(id: "m1", state: .ready, isVisible: true), Case(id: "m2", state: .ready, isProtected: true)])
        XCTAssertEqual(said.shown, [])
    }

    func test_severalTogether_makeOnePillWithoutADestination() async throws {
        let said = try await pills([Case(id: "m1", state: .ready), Case(id: "m2", state: .ready), Case(id: "m3", state: .failed)])
        XCTAssertEqual(said.shown.count, 1)
        XCTAssertEqual(said.shown.first?.message, MeeshyTranslationSheetWords().manyReady(2))
        XCTAssertNil(said.shown.first?.actionLabel)
    }
}
