import XCTest
import SwiftUI
import UIKit
@testable import Meeshy
import MeeshySDK

/// #22601 — l'entrée « My Kernel » des réglages n'existe que sur un serveur qui
/// sert le Kernel : jamais grisée, jamais « bientôt », simplement absente.
@MainActor
final class KernelEntryAvailabilityTests: XCTestCase {

    private static let origin = "https://gate.meeshy.me"

    private func memory() -> GatewayCapabilityMemory {
        let suite = "KernelEntryAvailabilityTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        return GatewayCapabilityMemory(defaults: defaults)
    }

    private static let routeNotFound = Data(#"{"message":"Route GET:/api/v1/me/kernel not found","error":"Not Found","statusCode":404}"#.utf8)

    func test_isShown_onlyWhenTheServerServesTheKernel() {
        XCTAssertTrue(KernelEntryAvailability.isShown(.served, hasClient: true))
        XCTAssertFalse(KernelEntryAvailability.isShown(.absent, hasClient: true))
        XCTAssertFalse(KernelEntryAvailability.isShown(.unknown, hasClient: true))
    }

    func test_resolve_unknownServer_readsTheStatusOnce_andShowsWhatItLearned() async {
        let memory = memory()
        var reads = 0
        let verdict = await KernelEntryAvailability.resolve(hasClient: true, memory: memory, origin: Self.origin) {
            reads += 1
            memory.observe(.kernel, origin: Self.origin, status: 200, body: Data())
        }
        XCTAssertEqual(reads, 1)
        XCTAssertEqual(verdict, .served)
    }

    func test_resolve_serverWithoutTheRoute_hidesTheEntry() async {
        let memory = memory()
        let verdict = await KernelEntryAvailability.resolve(hasClient: true, memory: memory, origin: Self.origin) {
            memory.observe(.kernel, origin: Self.origin, status: 404, body: Self.routeNotFound)
        }
        XCTAssertEqual(verdict, .absent)
        XCTAssertFalse(KernelEntryAvailability.isShown(verdict, hasClient: true))
    }

    func test_resolve_knownVerdict_costsNoRequest() async {
        let memory = memory()
        memory.observe(.kernel, origin: Self.origin, status: 404, body: Self.routeNotFound)
        var reads = 0
        let verdict = await KernelEntryAvailability.resolve(hasClient: true, memory: memory, origin: Self.origin) { reads += 1 }
        XCTAssertEqual(reads, 0)
        XCTAssertEqual(verdict, .absent)
    }

    // MARK: - Mes scènes : la puce attend le verdict, et l'écran le suit

    @MainActor private final class SeenScenes {
        nonisolated deinit {}
        var verdict: GatewayCapabilityVerdict = .unknown
        var reads = 0
    }

    private func watch(_ seen: SeenScenes, memory: GatewayCapabilityMemory, reads: Bool,
                       _ read: @escaping @MainActor () -> Void) -> RenderedScreen {
        RenderedScreen(Text(verbatim: "espace").modifier(MediaLibraryVerdictWatch(
            verdict: Binding(get: { seen.verdict }, set: { seen.verdict = $0 }), reads: reads, memory: memory,
            readScenes: {
                seen.reads += 1
                read()
            })), size: CGSize(width: 402, height: 200))
    }

    func test_scenes_unknownServer_areReadOnce_andTheScreenFollowsWhatIsLearned() async throws {
        let memory = memory()
        let seen = SeenScenes()
        let screen = watch(seen, memory: memory, reads: true) {
            memory.observe(.mediaLibrary, origin: GatewayCapabilityMemory.currentOrigin, status: 404, body: Self.routeNotFound)
        }
        defer { screen.dismount() }
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(seen.reads, 1)
        XCTAssertEqual(seen.verdict, .absent)

        memory.observe(.mediaLibrary, origin: GatewayCapabilityMemory.currentOrigin, status: 200, body: Data())
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(seen.verdict, .served, "la route déployée depuis paraît sans quitter l'écran")
        XCTAssertEqual(seen.reads, 1)
    }

    func test_scenes_areNotRead_whereTheirChipWouldNotShow_norWhenAlreadyKnown() async throws {
        let unknown = SeenScenes()
        let elsewhere = watch(unknown, memory: memory(), reads: false) {}
        defer { elsewhere.dismount() }
        let known = memory()
        known.observe(.mediaLibrary, origin: GatewayCapabilityMemory.currentOrigin, status: 200, body: Data())
        let served = SeenScenes()
        let screen = watch(served, memory: known, reads: true) {}
        defer { screen.dismount() }
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(unknown.reads, 0)
        XCTAssertEqual(served.reads, 0)
        XCTAssertEqual(served.verdict, .served)
    }
}

/// #22695, puis #23117 — l'espace Meeshy n'a plus d'origine Kernel : le Kernel
/// est l'onglet « My Kernel », et My Kernel n'a AUCUNE porte vers la Galerie ni
/// l'app Fichiers. On y ajoute par l'appui long « Ajouter au Kernel » des autres
/// navigations.
@MainActor
final class SourcesKernelTabAvailabilityTests: XCTestCase {

    func test_theSpaceOrigins_areScenesAndConversations_neverTheKernel() {
        XCTAssertEqual(SourcesSheet.Source.allCases.map(\.rawValue), ["scenes", "conversations"])
    }

    func test_theSpaceSheet_holdsOnlyTheVaultOfTheMyKernelPage() throws {
        let sheet = try Self.kernelSource("SourcesSheet.swift")
        XCTAssertEqual(sheet.components(separatedBy: "KernelVaultModel.forNewScreen()").count - 1, 1,
                       "seul MyKernelPage tient un coffre : la source .kernel de l'espace est morte")
    }

    /// Aucune porte Galerie ni Fichiers dans My Kernel : ni `PhotosPicker`, ni `fileImporter` dans les vues du
    /// Kernel ni dans l'espace Meeshy : « Parcourir les fichiers » y ouvre la porte de l'hôte (#23118).
    func test_myKernel_hasNoGalleryNorFilesDoor() throws {
        let folder = Self.kernelFolder
        let files = try FileManager.default.contentsOfDirectory(atPath: folder.path).filter { $0.hasSuffix(".swift") }
        XCTAssertFalse(files.isEmpty)
        for file in files {
            let source = try String(contentsOf: folder.appendingPathComponent(file), encoding: .utf8)
            XCTAssertFalse(source.contains("PhotosPicker("), "\(file) ouvre la pellicule depuis le Kernel")
            XCTAssertFalse(source.contains(".fileImporter("), "\(file) ouvre l'app Fichiers depuis le Kernel")
            XCTAssertFalse(source.contains("struct KernelAddView"), "\(file) garde l'ajout « Depuis la pellicule / Fichiers »")
            XCTAssertFalse(source.contains("KernelAddView("), "\(file) ouvre l'ancien ajout du Kernel")
        }
    }

    func test_myKernelPage_carriesNoGalleryNorFilesDoor() throws {
        let sheet = try Self.kernelSource("SourcesSheet.swift")
        let page = try XCTUnwrap(sheet.range(of: "struct MyKernelPage")).lowerBound
        let body = String(sheet[page...])
        XCTAssertFalse(body.contains("fileImporter"))
        XCTAssertFalse(body.contains("PhotosPicker"))
    }

    /// La phrase qui dit comment ajouter remplace les portes : localisée, elle nomme le geste et l'action.
    func test_theAddHint_namesTheLongPressAndTheAction() {
        let french = Bundle.main.path(forResource: "fr", ofType: "lproj").flatMap(Bundle.init(path:))
        for key in ["kernel.intro.adding.body", "kernel.intro.adding.body.messages"] {
            let hint = french?.localizedString(forKey: key, value: nil, table: nil) ?? ""
            XCTAssertTrue(hint.localizedCaseInsensitiveContains("appui long"), hint)
            XCTAssertTrue(hint.contains("%@"), hint)
        }
        XCTAssertTrue(KernelIntroCopy.body(.adding, alertsByMail: false, keepsMessages: true).contains(MessageActionVerb.keepInKernel.label))
    }

    private static var kernelFolder: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Kernel")
    }

    private static func kernelSource(_ name: String) throws -> String {
        try String(contentsOf: kernelFolder.appendingPathComponent(name), encoding: .utf8)
    }

    func test_aBuildWithoutTheClient_neverReadsTheKernelStatus() async {
        let suite = "SourcesKernelTabAvailabilityTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        var reads = 0
        let verdict = await KernelEntryAvailability.resolve(
            hasClient: false, memory: GatewayCapabilityMemory(defaults: defaults), origin: "https://gate.meeshy.me") { reads += 1 }
        XCTAssertEqual(reads, 0)
        XCTAssertFalse(KernelEntryAvailability.isShown(verdict, hasClient: false))
    }
}

/// #22948 — « Ouvrir » du toast « Gardé dans … » : l'onglet « My Kernel » du
/// panneau encore à l'écran, la feuille du Kernel sinon ; jamais un geste sans effet.
@MainActor
final class KernelOpenFromToastTests: XCTestCase {
    @MainActor private final class InlineHost: KernelInlineHost {
        nonisolated deinit {}
        var isOnScreen = true
        private(set) var opened = 0
        private(set) var chips: [KernelHomeChip] = []
        func openKernel(on chip: KernelHomeChip) {
            opened += 1
            chips.append(chip)
        }
    }

    @MainActor private final class SheetCount {
        nonisolated deinit {}
        var value = 0
    }

    private func presenter() -> (KernelOpenPresenter, SheetCount) {
        let sheets = SheetCount()
        return (KernelOpenPresenter(presentsSheet: { _ in sheets.value += 1 }), sheets)
    }

    func test_open_withThePanelOnScreen_switchesItsTab_withoutASheet() {
        let (presenter, sheets) = presenter()
        let panel = InlineHost()
        presenter.register(panel)
        presenter.open()
        XCTAssertEqual(panel.opened, 1)
        XCTAssertEqual(sheets.value, 0)
    }

    /// « Gardé dans Vidéos · Ouvrir » montre les Vidéos, pas l'accueil, dans l'onglet du panneau aussi.
    func test_open_showsTheFolderOfWhatWasKept() {
        let panel = InlineHost()
        let (presenter, sheets) = presenter()
        presenter.register(panel)
        presenter.open(on: .videos)

        XCTAssertEqual(panel.chips, [.videos])
        XCTAssertEqual(sheets.value, 0)
    }

    func test_theChipOfWhatWasKept_isItsFolder_orTheHomeWhenThereAreSeveral() {
        XCTAssertEqual(KernelHomeChip.holding([.video, .video]), .videos)
        XCTAssertEqual(KernelHomeChip.holding([.video, .image]), .home)
        XCTAssertEqual(KernelHomeChip.holding([]), .home)
        for folder in KernelCategory.allCases where KernelHomeChip.scrolling.contains(where: { $0.folder == folder }) {
            XCTAssertEqual(KernelHomeChip.holding([folder]).folder, folder)
        }
        XCTAssertEqual(KernelHomeChip.holding(.message), .messages)
        XCTAssertEqual(KernelHomeChip.holding(.publication), .publications)
        XCTAssertEqual(KernelHomeChip.holding(.community), .communities)
    }

    func test_open_withThePanelCoveredOrFolded_presentsTheSheet() {
        let (presenter, sheets) = presenter()
        let panel = InlineHost()
        panel.isOnScreen = false
        presenter.register(panel)
        presenter.open()
        XCTAssertEqual(panel.opened, 0)
        XCTAssertEqual(sheets.value, 1)
    }

    func test_open_afterThePanelIsGone_presentsTheSheet() {
        let (presenter, sheets) = presenter()
        autoreleasepool { presenter.register(InlineHost()) }
        presenter.open()
        XCTAssertEqual(sheets.value, 1)
    }

    func test_open_aHiddenPanelBesideAShownOne_goesToTheShownOne() {
        let (presenter, sheets) = presenter()
        let (hidden, shown) = (InlineHost(), InlineHost())
        hidden.isOnScreen = false
        presenter.register(hidden)
        presenter.register(shown)
        presenter.open()
        XCTAssertEqual([hidden.opened, shown.opened, sheets.value], [0, 1, 0])
    }

    /// La sonde du panneau : hors d'une fenêtre, elle ne se dit jamais à l'écran.
    func test_theProbe_outsideAWindow_isNotOnScreen() {
        let probe = KernelInlineHostProbe.ProbeView(frame: CGRect(x: 0, y: 0, width: 100, height: 100))
        XCTAssertFalse(probe.isOnScreen)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 640))
        window.addSubview(probe)
        XCTAssertTrue(probe.isOnScreen)
        probe.frame.origin.y = 640
        XCTAssertFalse(probe.isOnScreen, "un panneau replié sous le bord de l'écran")
    }
}
