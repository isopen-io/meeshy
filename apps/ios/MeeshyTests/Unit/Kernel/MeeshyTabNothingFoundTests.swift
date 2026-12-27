import MeeshySDK
import MeeshyUI
import SwiftUI
import XCTest
@testable import Meeshy

/// **Une puce de l'espace Meeshy qui ne trouve rien** (#26246) répond comme les puces de fichier : « Rien dans … » et
/// « Chercher partout » quand Récents a une réponse, sinon « Aucun résultat » et « Effacer la recherche ». Hors du
/// panneau, hors ligne ou pendant une lecture, la page garde ses états.
@MainActor
final class MeeshyTabNothingFoundTests: XCTestCase {

    private final class Panel: ObservableObject {
        @Published var selection = ComposerDrawerSelection()
        nonisolated deinit {}
        var binding: Binding<ComposerDrawerSelection> { Binding(get: { self.selection }, set: { self.selection = $0 }) }
    }

    private struct Harness: View {
        @ObservedObject var panel: Panel
        let files: ComposerRecentFilesModel?
        let page: AnyView

        var body: some View {
            page.environment(\.composerPanelQuery, ComposerDrawerSelection.query(.meeshy, in: panel.binding))
                .environment(\.composerMeeshyFiles, files)
        }
    }

    private var screen: RenderedScreen?

    override func tearDown() async throws {
        screen?.dismount()
        screen = nil
        try await super.tearDown()
    }

    // MARK: Conversations, Médias, Audios, Documents

    func test_conversations_foundInRecents_offersToSearchEverywhere_andGoesThere() async {
        for family in [MeeshySpaceFilter.conversations, .media, .audios, .documents] {
            let panel = show(conversations(family), chip: family, text: "bill")
            await expect(says: nothingIn(family), family.rawValue)
            XCTAssertTrue(screen?.activate(labeled: everywhere) ?? false, family.rawValue)
            XCTAssertEqual(panel.selection.meeshyChip, .file(.recents))
            XCTAssertEqual(panel.selection.searches[.meeshy], "bill", "le texte se garde")
            screen?.dismount()
        }
    }

    func test_conversations_foundNowhere_offersToClear() async {
        let panel = show(conversations(.conversations), chip: .conversations, text: "zzz")
        await expect(says: noResult)
        XCTAssertFalse(screen?.says(everywhere) ?? true)
        XCTAssertTrue(screen?.activate(labeled: clear) ?? false)
        XCTAssertNil(panel.selection.searches[.meeshy])
    }

    func test_conversations_offline_keepsItsOwnState() async {
        show(conversations(.conversations, answer: { throw URLError(.notConnectedToInternet) }), chip: .conversations, text: "bill")
        await expect(says: offline)
        XCTAssertFalse(saysNothingFound)
    }

    func test_conversations_stillReading_neverConcludes() async throws {
        show(conversations(.conversations, answer: { try await Task.sleep(for: .seconds(30)); return [] }),
             chip: .conversations, text: "bill")
        try await Task.sleep(for: .seconds(1))
        XCTAssertFalse(saysNothingFound)
    }

    // MARK: Scènes, Stories, Réels, Publications

    func test_scenes_foundInRecents_offersToSearchEverywhere() async {
        for chip in [MeeshySpaceFilter.scenes, .stories, .reels, .posts] {
            let panel = show(scenes(chip), chip: chip, text: "bill")
            await expect(says: nothingIn(chip), chip.rawValue)
            XCTAssertTrue(screen?.activate(labeled: everywhere) ?? false, chip.rawValue)
            XCTAssertEqual(panel.selection.meeshyChip, .file(.recents))
            screen?.dismount()
        }
    }

    func test_scenes_foundNowhere_offersToClear() async {
        show(scenes(.scenes), chip: .scenes, text: "zzz")
        await expect(says: noResult)
        XCTAssertTrue(screen?.says(clear) ?? false)
    }

    func test_scenes_offline_keepsItsOwnState() async {
        show(scenes(.scenes, answer: { throw URLError(.notConnectedToInternet) }), chip: .scenes, text: "bill")
        await expect(says: offline)
        XCTAssertFalse(saysNothingFound)
    }

    // MARK: Liens

    func test_links_foundInRecents_offersToSearchEverywhere() async {
        let panel = show(links(), chip: .links, text: "bill")
        await expect(says: nothingIn(.links))
        XCTAssertTrue(screen?.activate(labeled: everywhere) ?? false)
        XCTAssertEqual(panel.selection.meeshyChip, .file(.recents))
    }

    func test_links_foundNowhere_offersToClear() async {
        show(links(), chip: .links, text: "zzz")
        await expect(says: noResult)
        XCTAssertTrue(screen?.says(clear) ?? false)
    }

    func test_links_offline_keepsItsOwnState() async {
        show(links(failure: URLError(.notConnectedToInternet)), chip: .links, text: "bill")
        await expect(says: ConversationMediaHubCopy.offlineEmpty)
        XCTAssertFalse(saysNothingFound)
    }

    /// « Chercher partout » ne trahit pas un fichier verrouillé : la recherche ne trouve rien, et ne dit rien d'autre (#26286).
    func test_everywhere_neverPromisesALockedFile() async {
        show(conversations(.conversations), chip: .conversations, text: "bill", locked: ["c"])
        await expect(says: noResult)
        XCTAssertFalse(screen?.says(everywhere) ?? true)
    }

    // MARK: Sans les fichiers, sans le panneau

    func test_withoutFilesServed_neverPromisesEverywhere() async {
        show(conversations(.conversations), chip: .conversations, text: "bill", servesFiles: false)
        await expect(says: noResult)
        XCTAssertFalse(screen?.says(everywhere) ?? true)
    }

    func test_outsideThePanel_nothingChanges() {
        XCTAssertFalse(ComposerMeeshyNothingFound.concludes(nil, answered: true))
    }

    /// Le panneau remet bien les fichiers de Récents à la page de la puce.
    func test_thePanel_handsItsFilesToTheSpacePage() async {
        let panel = Panel()
        panel.selection.meeshyChip = .space(.conversations)
        panel.selection.searches[.meeshy] = "bill"
        let offer = ComposerAttachmentOffer(photoLibrary: false, recentMediaStrip: false, file: true, sources: true,
                                            contact: false, poll: false, location: false, emoji: false, sticker: false)
        var wiring = ComposerAddPanelWiring(wired: offer)
        wiring.files = ComposerFilesWiring(model: files, attach: { _ in })
        wiring.meeshy = ComposerMeeshyWiring(chosen: .space(.conversations), onChip: { _ in }, space: [.conversations])
        wiring.searching = panel.binding
        let page = conversations(.conversations)
        wiring.inline = ComposerDrawerInlinePages { $0 == .meeshy ? page : nil }
        screen = RenderedScreen(
            ComposerAddPanelView(seed: .open, wiring: wiring, selection: .constant(.meeshy),
                                 onClosePanel: {}, header: { EmptyView() }, recents: { EmptyView() }),
            size: CGSize(width: 402, height: 700))
        await expect(says: nothingIn(.conversations))
    }

    // MARK: - Fabriques

    @discardableResult
    private func show(_ page: AnyView, chip: MeeshySpaceFilter, text: String, servesFiles: Bool = true, locked: Set<String> = []) -> Panel {
        let panel = Panel()
        panel.selection.meeshyChip = .space(chip)
        panel.selection.searches[.meeshy] = text
        screen = RenderedScreen(Harness(panel: panel, files: servesFiles ? makeFiles(locked: locked) : nil, page: page),
                                size: CGSize(width: 402, height: 700))
        return panel
    }

    private var files: ComposerRecentFilesModel { makeFiles(locked: []) }

    private func makeFiles(locked: Set<String>) -> ComposerRecentFilesModel {
        ComposerRecentFilesModel(read: {
            [ShareableFileAttachment(attachmentId: "a", conversationId: "c", senderId: "s", senderName: "Awa", name: "Billet.pdf",
                                     mimeType: "application/pdf", fileUrl: "/api/v1/attachments/a", fileSize: 10, kind: .document,
                                     passedAt: Date(timeIntervalSince1970: 0))]
        }, locks: { ConversationContentLocks(isKnown: true, ids: locked) })
    }

    private func conversations(_ family: MeeshySpaceFilter,
                               answer: @escaping @Sendable () async throws -> [ConversationSourceView.Item] = { [] }) -> AnyView {
        let model = ConversationSourceModel(fetch: { _ in try await answer() }, store: FakeConversationSourceStore(), owner: { "me" })
        return AnyView(ConversationSourceView(onPick: { _ in }, exits: exits, family: family, inlineField: true, model: model))
    }

    private func scenes(_ chip: MeeshySpaceFilter,
                        answer: @escaping @Sendable () async throws -> [KernelService.SceneMedia] = { [] }) -> AnyView {
        let model = SceneSourceModel(fetch: { _, _ in try await answer() }, cache: SceneMediaCache(), owner: { "me" })
        return AnyView(SceneSourceView(onPick: { _ in }, exits: exits, kinds: chip.sceneKinds, layout: .sections, model: model))
    }

    private func links(failure: Error? = nil) -> AnyView {
        let service = MockMessageService()
        if let failure { service.listMediaResult = .failure(failure) }
        let model = ConversationMediaHubViewModel(conversationId: "c", messageService: service, store: InMemoryConversationMediaHubStore(),
                                                  currentUserId: { "me" }, preferredLanguages: { ["fr"] }, isHidden: { _ in false },
                                                  debounce: .zero)
        return AnyView(ComposerLinksPage(links: ComposerConversationLinks(conversationId: "c", accentHex: "6366F1", onLink: { _ in }),
                                         model: model))
    }

    private var exits: SourcesExits { SourcesExits(browseFiles: {}) }

    // MARK: - Ce que l'écran dit

    private func found(_ outcome: ComposerPanelSearchOutcome, _ chip: MeeshySpaceFilter = .conversations) -> ComposerPanelNothingFound {
        ComposerPanelNothingFound(outcome: outcome, filterName: chip.label, tint: .blue, onEverywhere: {}, onClear: {})
    }
    private func nothingIn(_ chip: MeeshySpaceFilter) -> String { found(.elsewhere, chip).title }
    private var noResult: String { found(.nothing).title }
    private var everywhere: String { found(.elsewhere).action.title }
    private var clear: String { found(.nothing).action.title }
    private var offline: String { String(localized: "sources.offline", defaultValue: "Pas de connexion") }
    private var saysNothingFound: Bool { [noResult, everywhere, clear].contains { screen?.says($0) ?? false } }

    private func expect(says text: String, _ context: String = "", file: StaticString = #filePath, line: UInt = #line) async {
        for _ in 0..<80 where !(screen?.says(text) ?? false) { try? await Task.sleep(for: .milliseconds(50)) }
        XCTAssertTrue(screen?.says(text) ?? false, "« \(text) » attendu \(context)", file: file, line: line)
    }
}
