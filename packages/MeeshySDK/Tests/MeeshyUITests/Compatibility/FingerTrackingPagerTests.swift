import XCTest
import SwiftUI
import UIKit
import Combine
@testable import MeeshyUI

/// **Le pager plein écran montre la page liée, ne construit que ses voisines et
/// la suit par son identité** (#21750, reprise des garanties de #11162 pour le
/// mode `.fingerTracking`). Le témoin lit ce que l'utilisateur VOIT — la page
/// posée à l'origine de la fenêtre — et compte les pages construites.
@MainActor
final class FingerTrackingPagerTests: XCTestCase {

    private struct Page: Identifiable, Equatable {
        let id: String
    }

    @MainActor
    private final class PagerModel: ObservableObject {
        @Published var items: [Page]
        @Published var current: String?

        init(ids: [String], current: String) {
            items = ids.map(Page.init(id:))
            self.current = current
        }
    }

    @MainActor
    private final class Recorder {
        private(set) var builtIDs: Set<String> = []
        private(set) var minX: [String: CGFloat] = [:]
        func built(_ id: String) { builtIDs.insert(id) }
        func place(_ id: String, _ x: CGFloat) { minX[id] = x }
        func leave(_ id: String) { minX[id] = nil }
    }

    private struct PageBody: View {
        let id: String
        let recorder: Recorder

        var body: some View {
            recorder.built(id)
            return Text(id)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .onGeometryChange(for: CGFloat.self, of: { $0.frame(in: .global).minX }) { x in
                    recorder.place(id, x)
                }
                .onDisappear { recorder.leave(id) }
        }
    }

    private struct Host: View {
        @ObservedObject var model: PagerModel
        let recorder: Recorder

        var body: some View {
            AdaptiveHorizontalPager(items: model.items, currentPageID: $model.current,
                                    paging: .fingerTracking) { _, page in
                PageBody(id: page.id, recorder: recorder)
            }
        }
    }

    private var retainedWindows: [UIWindow] = []

    override func tearDown() {
        retainedWindows.forEach { $0.isHidden = true }
        retainedWindows = []
        super.tearDown()
    }

    private func mount(_ model: PagerModel, _ recorder: Recorder) {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 300, height: 600))
        window.rootViewController = UIHostingController(rootView: Host(model: model, recorder: recorder))
        window.isHidden = false
        window.layoutIfNeeded()
        retainedWindows.append(window)
        settle()
    }

    private func settle() {
        for _ in 0..<6 { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
    }

    private func visibleID(_ recorder: Recorder, among ids: [String]) -> String? {
        ids.first { id in recorder.minX[id].map { abs($0) < 0.5 } ?? false }
    }

    func test_open_showsTheLinkedPage() {
        let model = PagerModel(ids: ["a", "b", "c", "d"], current: "c")
        let recorder = Recorder()
        mount(model, recorder)

        XCTAssertEqual(visibleID(recorder, among: model.items.map(\.id)), "c")
        XCTAssertEqual(recorder.minX["b"], -300)
        XCTAssertEqual(recorder.minX["d"], 300)
    }

    func test_openingFarIn_buildsOnlyThePageAndItsNeighbours() {
        let ids = (0..<900).map { "p\($0)" }
        let model = PagerModel(ids: ids, current: "p899")
        let recorder = Recorder()
        mount(model, recorder)

        XCTAssertEqual(recorder.builtIDs, ["p898", "p899"])
    }

    func test_olderPagesArrivingBefore_keepShowingTheLinkedPage() {
        let model = PagerModel(ids: ["a", "b", "c", "d"], current: "c")
        let recorder = Recorder()
        mount(model, recorder)

        model.items = ["x", "y", "z", "a", "b", "c", "d"].map(Page.init(id:))
        settle()

        XCTAssertEqual(model.current, "c")
        XCTAssertEqual(visibleID(recorder, among: model.items.map(\.id)), "c")
    }

    func test_bindingChangedElsewhere_showsTheNewPage() {
        let model = PagerModel(ids: ["a", "b", "c", "d"], current: "a")
        let recorder = Recorder()
        mount(model, recorder)

        model.current = "d"
        settle()

        XCTAssertEqual(visibleID(recorder, among: model.items.map(\.id)), "d")
    }
}
