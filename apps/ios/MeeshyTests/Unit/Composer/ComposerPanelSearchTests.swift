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

    func test_outcome_whileAListIsStillRead_neverSaysNothing() {
        XCTAssertEqual(ComposerPanelSearchOutcome.of(isSearching: true, inFilter: 0, isReading: true, inTab: 0), .reading)
        XCTAssertEqual(ComposerPanelSearchOutcome.of(isSearching: true, inFilter: 0, isReading: true, inTab: 2), .elsewhere,
                       "ce qui est déjà trouvé ailleurs se propose sans attendre")
        XCTAssertEqual(ComposerPanelSearchOutcome.of(isSearching: true, inFilter: 1, isReading: true, inTab: 1), .list)
    }

    // MARK: Le texte du panneau, remis aux pages

    private func query(_ tab: ComposerDrawerTab, _ box: SelectionBox) throws -> ComposerPanelQuery {
        try XCTUnwrap(ComposerDrawerSelection.query(tab, in: box.binding))
    }

    private final class SelectionBox {
        var value = ComposerDrawerSelection()
        var binding: Binding<ComposerDrawerSelection> { Binding(get: { self.value }, set: { self.value = $0 }) }
    }

    func test_query_clearingTheText_alsoLeavesEverywhere() throws {
        let box = SelectionBox()
        try query(.emoji, box).write("coeur")
        try query(.emoji, box).onEverywhere(true)
        XCTAssertTrue(try query(.emoji, box).everywhere)
        XCTAssertEqual(try query(.stickers, box).text, "", "chaque onglet a son texte")

        try query(.emoji, box).write("")
        XCTAssertFalse(try query(.emoji, box).everywhere)
        XCTAssertFalse(try query(.emoji, box).isSearching)
    }

    /// Le geste gardé d'AVANT « Chercher partout » est celui que la puce joue après.
    func test_chip_drawnBeforeEverywhere_stillBringsBackToItsFilter() throws {
        let box = SelectionBox()
        var chosen: String?
        let filters = MeeshyAddPanelFilters(chips: [MeeshyChip(id: "gif", title: "GIF")], selection: ["recents"], label: "") { chosen = $1 }
        let before = filters.searched(try query(.stickers, box))
        XCTAssertEqual(before.selection, ["recents"])
        try query(.stickers, box).onEverywhere(true)
        XCTAssertEqual(filters.searched(try query(.stickers, box)).selection, [])

        before.onChange(["gif"], "gif")
        XCTAssertFalse(try query(.stickers, box).everywhere)
        XCTAssertEqual(chosen, "gif")
    }

    func test_query_everywhereInMeeshy_goesToTheChipThatShowsEveryFile_andKeepsTheText() throws {
        let box = SelectionBox()
        box.value.meeshyChip = .file(.documents)
        try query(.meeshy, box).write("contrat")
        try query(.meeshy, box).onEverywhere(true)
        XCTAssertEqual(box.value.meeshyChip, .file(.recents))
        XCTAssertEqual(try query(.meeshy, box).text, "contrat")
    }

    func test_kernel_hasNoField_untilItSaysItCanBeSearched() throws {
        let box = SelectionBox()
        XCTAssertFalse(box.value.isSearchable(.kernel), "fermé : rien à y chercher")
        XCTAssertTrue(box.value.isSearchable(.stickers))
        try query(.kernel, box).onSearchable(true)
        XCTAssertTrue(box.value.isSearchable(.kernel))
        try query(.kernel, box).onSearchable(false)
        XCTAssertFalse(box.value.isSearchable(.kernel))
    }

    func test_emoji_searchAddsToTheChosenCategory() {
        let faces = EmojiCategory(name: "Visages", icon: "face.smiling", emojis: ["😀", "😢"])
        let symbols = EmojiCategory(name: "Symboles", icon: "heart", emojis: ["❤️", "💔"])
        let state = ComposerEmojiDrawerState(recents: ["❤️"], chosen: .category(0), categories: [faces, symbols]) { _ in }
        XCTAssertEqual(state.found("cœur", everywhere: false), [], "aucun cœur parmi les visages")
        XCTAssertEqual(state.found("Cœur", everywhere: true), ["❤️", "💔"], "la ligature aussi")
        XCTAssertEqual(state.found("coeu", everywhere: true), ["❤️", "💔"], "un début de mot suffit, chacun paraît une fois")
        XCTAssertEqual(state.found("TRISTE", everywhere: false), ["😢"])
        XCTAssertEqual(state.found("grinning", everywhere: false), ["😀"], "le nom Unicode répond aussi")
        XCTAssertEqual(state.found("  ", everywhere: false), ["😀", "😢"], "rien d'écrit : la catégorie entière")
    }

    // MARK: Chercher par nom

    private func file(_ name: String, from sender: String) -> ShareableFileAttachment {
        ShareableFileAttachment(attachmentId: name, conversationId: "conv", senderId: "s", senderName: sender,
                                name: name, mimeType: "application/pdf", fileUrl: "", fileSize: 10,
                                kind: .document, passedAt: Date(timeIntervalSince1970: 0))
    }

    func test_files_areFoundByTheirName_orByWhoSentThem() {
        let files = [file("Contrat été.pdf", from: "Awa"), file("Notes.pdf", from: "Kaï")]
        func names(_ text: String) -> [String] {
            ComposerFilesShelf.matching(files, words: ComposerContactQuery(text)).map(\.name)
        }
        XCTAssertEqual(names("ete"), ["Contrat été.pdf"])
        XCTAssertEqual(names("kai"), ["Notes.pdf"])
        XCTAssertEqual(names("absent"), [])
        XCTAssertEqual(names("").count, 2)
    }

    func test_kernel_isFoundByName_amongWhatIsAlreadyDecoded() throws {
        let entries = [try KernelVaultModelTests.entry(id: "Plage"), try KernelVaultModelTests.entry(id: "Forêt")]
        XCTAssertEqual(KernelSearch.found(entries, words: ComposerContactQuery("foret")).map(\.id), ["Forêt"])
        XCTAssertEqual(KernelSearch.found(entries, words: ComposerContactQuery("")).count, 2)
    }

    func test_prompt_followsTheChip_andStaysTheOneKlipyRequires() {
        XCTAssertEqual(StickerFlatHostSearch.prompt(for: .gif), "Search KLIPY")
        XCTAssertNotEqual(StickerFlatHostSearch.prompt(for: .duo), "Search KLIPY")
        XCTAssertNotEqual(ComposerMeeshyChip.file(.recents).searchPrompt, ComposerMeeshyChip.space(.stories).searchPrompt)
        XCTAssertNotEqual(ComposerMeeshyChip.space(.stories).searchPrompt, ComposerMeeshyChip.space(.media).searchPrompt)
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
