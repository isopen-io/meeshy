import XCTest
import SwiftUI
import MeeshyUI
@testable import Meeshy

/// La réserve sous les disques flottants (#22115) vit DANS le contenu défilant : l'offset rapporté à
/// l'en-tête repliable vaut 0 au repos, et la première ligne commence sous le disque. Une feuille qui
/// recouvre les disques ne réserve rien.
@MainActor
final class ContactsScrollRestingOffsetTests: XCTestCase {

    private final class Recorder {
        var values: [CGFloat] = []
    }

    /// La hauteur de l'en-tête, déplié (64 pt, comme `CollapsibleHeader`).
    private final class HeaderModel: ObservableObject {
        @Published var height: CGFloat = 64
    }

    private struct Marker: UIViewRepresentable {
        let identifier: String
        func makeUIView(context: Context) -> UIView {
            let view = UIView()
            view.accessibilityIdentifier = identifier
            view.isUserInteractionEnabled = false
            return view
        }
        func updateUIView(_ uiView: UIView, context: Context) {}
    }

    /// Un en-tête au-dessus de la liste : quand il se replie, le haut de liste remonte.
    private struct Harness: View {
        let recorder: Recorder
        let discs: [CGRect]
        let covered: Bool
        @ObservedObject var header: HeaderModel

        var body: some View {
            VStack(spacing: 0) {
                Color.gray.frame(height: header.height)
                if covered {
                    list.coversFloatingDiscs()
                } else {
                    list
                }
            }
            .environment(\.floatingDiscFrames, discs)
        }

        private var list: some View {
            ScrollView(.vertical, showsIndicators: false) {
                ContactsScrollSentinel()
                Marker(identifier: "firstRow").frame(height: 60)
                Color.clear.frame(height: 2000)
            }
            .reportsContactsScroll(active: true, onChange: { recorder.values.append($0) })
        }
    }

    private var window: UIWindow?
    /// Sous la zone sûre (62) et l'en-tête (64) : le disque mord le haut de la liste.
    private let disc = CGRect(x: 20, y: 140, width: 52, height: 52)

    private func render(covered: Bool = false, recorder: Recorder = Recorder(), header: HeaderModel = HeaderModel()) -> UIView {
        let host = UIHostingController(rootView: Harness(recorder: recorder, discs: [disc], covered: covered, header: header))
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        window.rootViewController = host
        window.makeKeyAndVisible()
        self.window = window
        settle(window)
        return host.view
    }

    private func settle(_ window: UIWindow) {
        for _ in 0..<8 {
            window.layoutIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        }
    }

    override func tearDown() async throws {
        window?.rootViewController = nil
        window?.isHidden = true
        window = nil
        try await super.tearDown()
    }

    private func frame(_ identifier: String, in root: UIView) -> CGRect? {
        if root.accessibilityIdentifier == identifier { return root.convert(root.bounds, to: nil) }
        for sub in root.subviews {
            if let found = frame(identifier, in: sub) { return found }
        }
        return nil
    }

    func test_atRest_theReportedOffsetIsZero_evenUnderADisc() throws {
        let recorder = Recorder()
        _ = render(recorder: recorder)
        let last = try XCTUnwrap(recorder.values.last, "aucun offset rapporté")
        XCTAssertTrue(recorder.values.allSatisfy { abs($0) < 0.5 },
                      "au repos l'en-tête doit lire 0, la réserve ne retarde pas son repli — lus : \(recorder.values)")
        XCTAssertEqual(last, 0, accuracy: 0.5)
    }

    func test_atRest_theFirstRowStartsBelowTheDisc() throws {
        let root = render()
        let row = try XCTUnwrap(frame("firstRow", in: root), "première ligne introuvable")
        XCTAssertGreaterThanOrEqual(row.minY, disc.maxY + FloatingDiscsClearance.gap - 0.5)
    }

    func test_aSheetCoveringTheDiscs_reservesNothing() throws {
        let root = render(covered: true)
        let row = try XCTUnwrap(frame("firstRow", in: root), "première ligne introuvable")
        XCTAssertLessThan(row.minY, disc.minY, "une feuille recouvre les disques : aucune bande vide en tête")
    }
}
