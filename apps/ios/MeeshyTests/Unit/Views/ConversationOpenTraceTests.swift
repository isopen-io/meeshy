import XCTest
@testable import Meeshy

/// #24171 — ce que l'utilisateur ressent à l'ouverture d'une conversation se mesure du TOUCHER sur la
/// ligne jusqu'à l'image où les bulles sont réellement à l'écran : la pose des bulles se COMMITE, puis
/// s'affiche à la vsync suivante. Une liste vide ne ferme pas l'intervalle : elle est précisément ce qu'on
/// cherche à faire disparaître.
@MainActor
final class ConversationOpenTraceTests: XCTestCase {

    private final class Clock {
        var now: CFTimeInterval = 100
    }

    private final class Reports {
        var durations: [(conversationId: String, milliseconds: Int)] = []
    }

    private final class Frames {
        var pending: [() -> Void] = []

        func vsync() {
            let due = pending
            pending = []
            due.forEach { $0() }
        }
    }

    private func makeSUT() -> (sut: ConversationOpenTrace, clock: Clock, reports: Reports, frames: Frames) {
        let clock = Clock()
        let reports = Reports()
        let frames = Frames()
        let sut = ConversationOpenTrace(
            now: { clock.now },
            nextFrame: { frames.pending.append($0) },
            report: { reports.durations.append(($0, $1)) }
        )
        return (sut, clock, reports, frames)
    }

    func test_snapshotWithMessages_afterTap_reportsTapToNextFrameOnce() {
        let (sut, clock, reports, frames) = makeSUT()

        sut.noteTap(conversationId: "c1")
        clock.now += 0.100
        sut.noteSnapshotApplied(conversationId: "c1", messageCount: 12)
        sut.noteSnapshotApplied(conversationId: "c1", messageCount: 13)
        clock.now += 0.020
        frames.vsync()
        frames.vsync()

        XCTAssertEqual(reports.durations.map(\.conversationId), ["c1"])
        XCTAssertEqual(reports.durations.map(\.milliseconds), [120])
    }

    func test_snapshotWithMessages_reportsNothingBeforeTheFrameIsShown() {
        let (sut, clock, reports, _) = makeSUT()

        sut.noteTap(conversationId: "c1")
        clock.now += 0.100
        sut.noteSnapshotApplied(conversationId: "c1", messageCount: 12)

        XCTAssertTrue(reports.durations.isEmpty)
    }

    func test_emptySnapshot_doesNotCloseTheOpening() {
        let (sut, clock, reports, frames) = makeSUT()

        sut.noteTap(conversationId: "c1")
        clock.now += 0.050
        sut.noteSnapshotApplied(conversationId: "c1", messageCount: 0)
        frames.vsync()

        XCTAssertTrue(reports.durations.isEmpty)

        clock.now += 0.400
        sut.noteSnapshotApplied(conversationId: "c1", messageCount: 3)
        frames.vsync()

        XCTAssertEqual(reports.durations.map(\.milliseconds), [450])
    }

    func test_snapshotOfAnotherConversation_doesNotCloseTheOpening() {
        let (sut, clock, reports, frames) = makeSUT()

        sut.noteTap(conversationId: "c1")
        clock.now += 0.080
        sut.noteSnapshotApplied(conversationId: "c2", messageCount: 9)
        frames.vsync()

        XCTAssertTrue(reports.durations.isEmpty)
    }

    func test_snapshotWithoutTap_reportsNothing() {
        let (sut, _, reports, frames) = makeSUT()

        sut.noteSnapshotApplied(conversationId: "c1", messageCount: 9)
        frames.vsync()

        XCTAssertTrue(reports.durations.isEmpty)
    }

    func test_secondTap_restartsTheClock() {
        let (sut, clock, reports, frames) = makeSUT()

        sut.noteTap(conversationId: "c1")
        clock.now += 2
        sut.noteTap(conversationId: "c1")
        clock.now += 0.090
        sut.noteSnapshotApplied(conversationId: "c1", messageCount: 4)
        frames.vsync()

        XCTAssertEqual(reports.durations.map(\.milliseconds), [90])
    }

    func test_tapOnAnotherConversation_beforeTheFrame_dropsTheStaleOpening() {
        let (sut, clock, reports, frames) = makeSUT()

        sut.noteTap(conversationId: "c1")
        clock.now += 0.050
        sut.noteSnapshotApplied(conversationId: "c1", messageCount: 4)
        sut.noteTap(conversationId: "c2")
        frames.vsync()

        XCTAssertTrue(reports.durations.isEmpty)
    }

    /// Une conversation ouverte par un lien (notification, lien profond, raccourci) se mesure comme une
    /// conversation touchée dans la liste : l'horloge part à l'arrivée du lien (#24171).
    func test_aConversationLink_startsTheOpeningClock() throws {
        let router = try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent("Meeshy/Features/Navigation/DeepLinkRouter.swift"),
            encoding: .utf8
        )
        let link = try XCTUnwrap(router.range(of: "case .conversation(let id, let draftText):\n            stageDraft"))

        XCTAssertTrue(
            router[link.upperBound...].prefix(240).contains("ConversationOpenTrace.shared.noteTap(conversationId: id)"),
            "un lien de conversation démarre l'intervalle Conversation.open"
        )
    }
}
