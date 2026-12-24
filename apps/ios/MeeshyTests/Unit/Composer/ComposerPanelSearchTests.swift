import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **La recherche du panneau d'ajout** (#26246) : elle s'ajoute au filtre choisi, dit ce qui se trouve ailleurs, et ne
/// change jamais de filtre sans un toucher.
@MainActor
final class ComposerPanelSearchTests: XCTestCase {

    private var selection = ComposerDrawerSelection()
    private var binding: Binding<ComposerDrawerSelection> {
        Binding(get: { self.selection }, set: { self.selection = $0 })
    }

    override func setUp() async throws {
        selection = ComposerDrawerSelection()
    }

    func test_outcome_withoutSearch_isTheList() {
        XCTAssertEqual(ComposerPanelSearchOutcome.of(isSearching: false, inFilter: 0, inTab: 4), .list)
    }

    func test_outcome_foundInTheFilter_isTheList() {
        XCTAssertEqual(ComposerPanelSearchOutcome.of(isSearching: true, inFilter: 1, inTab: 4), .list)
    }

    func test_outcome_foundOnlyElsewhere_offersToSearchEverywhere() {
        XCTAssertEqual(ComposerPanelSearchOutcome.of(isSearching: true, inFilter: 0, inTab: 4), .elsewhere)
    }

    func test_outcome_foundNowhere_isNothing() {
        XCTAssertEqual(ComposerPanelSearchOutcome.of(isSearching: true, inFilter: 0, inTab: 0), .nothing)
    }

    func test_search_isServedToContact_neverToPollNorGallery() {
        var wiring = ComposerAddPanelWiring(wired: offer)
        wiring.contacts = contacts
        wiring.searching = binding
        let served = ComposerAddPanelView<EmptyView, EmptyView>.search(
            tabs: [.gallery, .poll, .contact], wiring: wiring, onFocusChange: nil)
        XCTAssertEqual(Set(served.keys), [.contact])
    }

    func test_search_withoutAHostToKeepTheText_isNotServed() {
        var wiring = ComposerAddPanelWiring(wired: offer)
        wiring.contacts = contacts
        XCTAssertTrue(ComposerAddPanelView<EmptyView, EmptyView>.search(
            tabs: [.contact], wiring: wiring, onFocusChange: nil).isEmpty)
    }

    func test_changingFilter_keepsTheText() {
        write("awa")
        contacts?.onFilter(.friends)
        XCTAssertEqual(contacts?.page.query, "awa")
        XCTAssertEqual(contacts?.shown, .friends)
    }

    func test_everywhere_showsNoSelectedChip_untilAFilterIsTouched() {
        contacts?.onFilter(.friends)
        write("awa")
        contacts?.onEverywhere()
        XCTAssertEqual(contacts?.shown, .everywhere)
        XCTAssertEqual(contacts?.filters.chips.contains { contacts?.filters.selection.contains($0.id) == true }, false)
        contacts?.onFilter(.contacts)
        XCTAssertEqual(contacts?.shown, .contacts)
        XCTAssertEqual(contacts?.page.query, "awa")
    }

    func test_erasingTheText_leavesEverywhere_forTheFilterOfBefore() {
        contacts?.onFilter(.contacts)
        write("awa")
        contacts?.onEverywhere()
        write("")
        XCTAssertEqual(contacts?.shown, .contacts)
        write("lea")
        XCTAssertEqual(contacts?.shown, .contacts)
    }

    private var contacts: ComposerContactsWiring? {
        ComposerContactsWiring.bar(offer: offer, selection: binding, isGuest: false)
    }

    private var offer: ComposerAttachmentOffer {
        ComposerAttachmentOffer(photoLibrary: true, recentMediaStrip: false, file: false, sources: false,
                                contact: true, poll: true, location: false, emoji: false, sticker: false)
    }

    private func write(_ text: String) {
        ComposerDrawerSelection.search(.contact, prompt: "p", in: binding, onFocusChange: nil).text.wrappedValue = text
    }
}

/// **Toucher le champ ne fige pas l'app** (#26246) : le clavier fait rapetisser le panneau, la recherche se refermait
/// d'une fraction, le champ était désactivé et rendait le clavier, que SwiftUI lui redonnait — sans fin. Le témoin est
/// un champ réel dans une fenêtre réelle : une fois touché, il garde la frappe.
@MainActor
final class ComposerPanelSearchFocusTests: XCTestCase {

    private final class Host: ObservableObject {
        @Published var text = ""
        @Published var height: CGFloat = 740
    }

    private struct Harness: View {
        @ObservedObject var host: Host

        var body: some View {
            MeeshyAddPanel(
                label: "Ajouter", tabsLabel: "Onglets", tabs: [MeeshyAddPanelTab(id: "contact", title: "Contact")],
                initialTab: "contact",
                search: ["contact": MeeshyAddPanelSearch(label: "Rechercher", prompt: "Rechercher", text: $host.text,
                                                         onFocusChange: { focused in
                    withAnimation(.spring()) { host.height = focused ? 330 : 740 }
                })],
                restingHeight: 437, header: { EmptyView() }, page: { _ in Color.clear })
            .frame(width: 402, height: host.height)
            .frame(maxHeight: .infinity, alignment: .bottom)
        }
    }

    private var window: UIWindow?

    override func tearDown() async throws {
        window?.endEditing(true)
        window?.rootViewController = nil
        window?.isHidden = true
        window = nil
        try await super.tearDown()
    }

    func test_focusedField_keepsTheKeyboard_whileThePanelMakesRoomForIt() throws {
        let host = Host()
        let size = CGSize(width: 402, height: 874)
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(origin: .zero, size: size)
        let controller = UIHostingController(rootView: Harness(host: host))
        window.rootViewController = controller
        window.makeKeyAndVisible()
        self.window = window
        for _ in 0..<30 where textField(in: controller.view) == nil { run(0.1) }
        let field = try XCTUnwrap(textField(in: controller.view), "le panneau agrandi porte son champ : \(names(in: controller.view))")

        var losses = 0
        let watch = NotificationCenter.default.addObserver(forName: UITextField.textDidEndEditingNotification, object: field,
                                                           queue: nil) { _ in
            MainActor.assumeIsolated {
                losses += 1
                // La boucle ne rend pas la main : on la coupe pour que le témoin tombe au lieu de figer la suite.
                if losses > 3 { window.rootViewController = nil }
            }
        }
        defer { NotificationCenter.default.removeObserver(watch) }

        XCTAssertTrue(field.becomeFirstResponder())
        run(1.5)

        XCTAssertEqual(host.height, 330, "le panneau a cédé la place au clavier")
        XCTAssertEqual(losses, 0, "le champ ne rend jamais la frappe de lui-même")
        XCTAssertTrue(field.isFirstResponder)
    }

    private func run(_ seconds: TimeInterval) {
        RunLoop.main.run(until: Date().addingTimeInterval(seconds))
    }

    private func names(in root: UIView) -> [String] {
        [String(describing: type(of: root))] + root.subviews.flatMap { names(in: $0) }
    }

    private func textField(in root: UIView) -> UITextField? {
        if let field = root as? UITextField { return field }
        return root.subviews.lazy.compactMap { self.textField(in: $0) }.first
    }
}
