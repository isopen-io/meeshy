import XCTest
@testable import Meeshy

/// #24213 — l'ouverture d'un post ou d'une story se mesure du LIEN jusqu'à l'image où le contenu est à
/// l'écran : le contenu montré ferme l'intervalle à la vsync suivante, jamais au calcul.
@MainActor
final class ContentOpenTraceTests: XCTestCase {

    private final class Clock {
        var now: CFTimeInterval = 50
    }

    private final class Reports {
        var durations: [(kind: ContentOpenTrace.Kind, milliseconds: Int)] = []
    }

    private final class Frames {
        var pending: [() -> Void] = []

        func vsync() {
            let due = pending
            pending = []
            due.forEach { $0() }
        }
    }

    private func makeSUT() -> (sut: ContentOpenTrace, clock: Clock, reports: Reports, frames: Frames) {
        let clock = Clock()
        let reports = Reports()
        let frames = Frames()
        let sut = ContentOpenTrace(
            now: { clock.now },
            nextFrame: { frames.pending.append($0) },
            report: { reports.durations.append(($0, $1)) }
        )
        return (sut, clock, reports, frames)
    }

    func test_aPostShown_closesTheClockAtTheNextFrame() {
        let (sut, clock, reports, frames) = makeSUT()

        sut.noteLink(.post)
        clock.now += 0.120
        sut.noteShown(.post)
        XCTAssertTrue(reports.durations.isEmpty)
        clock.now += 0.008
        frames.vsync()

        XCTAssertEqual(reports.durations.map(\.kind), [.post])
        XCTAssertEqual(reports.durations.map(\.milliseconds), [128])
    }

    /// #24392 — chaque action se mesure sous son nom, et deux actions en cours ne se ferment pas l'une l'autre.
    func test_profileMapAndPanel_areEachMeasuredUnderTheirOwnName() {
        let (sut, clock, reports, frames) = makeSUT()

        sut.noteLink(.profile)
        clock.now += 0.050
        sut.noteLink(.panel)
        clock.now += 0.100
        sut.noteShown(.panel)
        frames.vsync()
        sut.noteLink(.map)
        clock.now += 0.030
        sut.noteShown(.profile)
        sut.noteShown(.map)
        frames.vsync()

        XCTAssertEqual(reports.durations.map(\.kind), [.panel, .profile, .map])
        XCTAssertEqual(reports.durations.map(\.milliseconds), [100, 180, 30])
    }

    /// Les étapes d'une ouverture se datent depuis le lien (#24213) : le journal dit à quel moment le post est
    /// sorti du cache, ou du réseau, et l'écart avec l'image se lit sans profileur.
    func test_elapsed_isMeasuredFromTheLink_andAbsentWithoutOne() {
        let (sut, clock, _, _) = makeSUT()
        XCTAssertNil(sut.elapsedMilliseconds(.post))

        sut.noteLink(.post)
        clock.now += 0.042

        XCTAssertEqual(sut.elapsedMilliseconds(.post), 42)
        XCTAssertNil(sut.elapsedMilliseconds(.story))
    }

    func test_contentShownWithoutALink_reportsNothing() {
        let (sut, _, reports, frames) = makeSUT()

        sut.noteShown(.story)
        frames.vsync()

        XCTAssertTrue(reports.durations.isEmpty)
    }

    func test_theOtherKindShown_doesNotCloseTheClock() {
        let (sut, clock, reports, frames) = makeSUT()

        sut.noteLink(.story)
        sut.noteShown(.post)
        frames.vsync()
        clock.now += 0.300
        sut.noteShown(.story)
        frames.vsync()

        XCTAssertEqual(reports.durations.map(\.kind), [.story])
        XCTAssertEqual(reports.durations.map(\.milliseconds), [300])
    }

    func test_aSecondShowing_reportsOnce() {
        let (sut, _, reports, frames) = makeSUT()

        sut.noteLink(.post)
        sut.noteShown(.post)
        sut.noteShown(.post)
        frames.vsync()
        sut.noteShown(.post)
        frames.vsync()

        XCTAssertEqual(reports.durations.count, 1)
    }

    func test_postAndStoryLinks_startTheClock_andTheirScreensCloseIt() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let read = { (path: String) in try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8) }

        XCTAssertTrue(try read("Meeshy/Features/Navigation/DeepLinkRouter.swift").contains("ContentOpenTrace.shared.noteLink("))
        XCTAssertTrue(try read("Meeshy/Features/Main/Views/PostDetailView.swift").contains("ContentOpenTrace.shared.noteShown(.post)"))
        XCTAssertTrue(try read("Meeshy/Features/Stories/Views/StoryViewerView.swift").contains("ContentOpenTrace.storyFirstFrame(storyId: id)"))
    }
}
